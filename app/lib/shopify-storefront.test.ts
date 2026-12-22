import assert from 'node:assert/strict';
import {describe, it} from 'node:test';
import {addCartLines, createCart, fetchShopifyCatalog, getCart, productRating, storefrontEndpoint, storefrontHeaders, storefrontRequest, withStorefrontBuyerIp} from './shopify-storefront.ts';

const ENV = {
  SHOPIFY_STORE_DOMAIN: 'open-drone-test.myshopify.com',
  SHOPIFY_STOREFRONT_TOKEN: 'test-token',
  SHOPIFY_STOREFRONT_API_VERSION: '2026-07',
  SHOPIFY_CHECKOUT_DOMAIN: 'checkout.opendrone.be',
  SHOPIFY_PRICES_INCLUDE_VAT: '1',
  SHOPIFY_PREVIEW_POLICY_JSON: JSON.stringify({
    'OPENRX-GEMINI': {saleMode: 'preorder', shipPromise: 'in about 10 weeks'},
  }),
} as Env;

function response(data: unknown): Response {
  return new Response(JSON.stringify({data}), {
    headers: {'Content-Type': 'application/json'},
  });
}

describe('Shopify Storefront catalog', () => {
  it('uses only a validated myshopify.com API origin', () => {
    assert.equal(
      storefrontEndpoint(ENV),
      'https://open-drone-test.myshopify.com/api/2026-07/graphql.json',
    );
    assert.throws(() =>
      storefrontEndpoint({...ENV, SHOPIFY_STORE_DOMAIN: 'attacker.test'}),
    );
  });

  it('maps Shopify variants onto the existing SKU catalog contract', async () => {
    let request: Request | undefined;
    const fetcher: typeof fetch = async (input, init) => {
      request = new Request(input, init);
      return response({
        products: {
          pageInfo: {hasNextPage: false},
          nodes: [
            {
              handle: 'openrx',
              title: 'OpenRX',
              description: 'Receiver',
              productType: 'ELRS Receiver',
              vendor: 'OpenDrone',
              featuredImage: {url: 'https://cdn.shopify.com/rx.png'},
              images: {nodes: [{url: 'https://cdn.shopify.com/rx.png'}]},
              variants: {
                pageInfo: {hasNextPage: false},
                nodes: [
                  {
                    id: 'gid://shopify/ProductVariant/1',
                    title: 'Gemini',
                    sku: 'OPENRX-GEMINI',
                    availableForSale: true,
                    image: null,
                    price: {amount: '39.99', currencyCode: 'EUR'},
                    compareAtPrice: {amount: '49.99', currencyCode: 'EUR'},
                    selectedOptions: [{name: 'Model', value: 'Gemini'}],
                  },
                ],
              },
            },
          ],
        },
      });
    };
    const catalog = await fetchShopifyCatalog(ENV, fetcher);
    const variant = catalog.products[0].variants[0];

    assert.equal(catalog.products[0].vendor, 'OpenDrone');
    assert.equal(variant.sku, 'OPENRX-GEMINI');
    assert.equal(variant.price, 39.99);
    assert.equal(variant.availability, 'preorder');
    assert.equal(variant.ship_promise, 'in about 10 weeks');
    assert.equal(variant.merchandise_id, 'gid://shopify/ProductVariant/1');
    assert.equal(variant.cart_add_url, '/api/shopify/cart?sku=OPENRX-GEMINI&qty=1');
    assert.equal(request?.headers.get('x-shopify-storefront-access-token'), 'test-token');
    assert.equal(request?.redirect, 'manual');
  });

  it('names a frame 5F before and after its option value is renamed', async () => {
    for (const value of ['5" Freestyle', '5F']) {
      const catalog = await fetchShopifyCatalog({...ENV, SHOPIFY_PREVIEW_POLICY_JSON: JSON.stringify({
        'OPENFRAME-5': {saleMode: 'preorder', shipPromise: 'in about 10 weeks'},
      })}, async () => response({products: {pageInfo: {hasNextPage: false}, nodes: [{
        handle: 'openframe', title: 'OpenFrame', description: '', productType: 'Frame', vendor: 'OpenDrone',
        featuredImage: null, images: {nodes: []},
        variants: {pageInfo: {hasNextPage: false}, nodes: [{
          id: 'gid://shopify/ProductVariant/5', title: value, sku: 'OPENFRAME-5', availableForSale: true, image: null,
          price: {amount: '49.00', currencyCode: 'EUR'}, compareAtPrice: null, selectedOptions: [{name: 'Model', value}],
        }]},
      }]}}));
      const [frame] = catalog.products[0].variants;
      assert.deepEqual([frame.title, frame.model, frame.options], ['5F', '5F', {Model: '5F'}], value);
    }
  });

  it('fails closed when a SKU is missing or duplicated', async () => {
    const fetcher: typeof fetch = async () =>
      response({
        products: {
          pageInfo: {hasNextPage: false},
          nodes: [
            {
              handle: 'bad', title: 'Bad', description: '', productType: '',
              featuredImage: null, images: {nodes: []},
              variants: {pageInfo: {hasNextPage: false}, nodes: [{
                id: 'gid://shopify/ProductVariant/1', title: 'Default', sku: '',
                availableForSale: true, image: null,
                price: {amount: '1.00', currencyCode: 'EUR'}, compareAtPrice: null,
                selectedOptions: [],
              }]},
            },
          ],
        },
      });
    await assert.rejects(fetchShopifyCatalog(ENV, fetcher), /missing or duplicate SKU/);
  });

  it('does not infer VAT inclusion or sale mode from Shopify fields', async () => {
    const fetcher: typeof fetch = async () => response({
      products: {pageInfo: {hasNextPage: false}, nodes: []},
    });
    await assert.rejects(
      fetchShopifyCatalog({...ENV, SHOPIFY_PRICES_INCLUDE_VAT: ''}, fetcher),
      /SHOPIFY_PRICES_INCLUDE_VAT|VAT-inclusive pricing/,
    );
  });
});

describe('Shopify hosted checkout handoff', () => {
  it('fails closed when the cart line query is incomplete', async () => {
    const id = 'gid://shopify/Cart/test?key=secret';
    await assert.rejects(
      getCart(ENV, id, async () => response({cart: {
        id,
        checkoutUrl: 'https://checkout.opendrone.be/checkouts/cn/abc',
        lines: {pageInfo: {hasNextPage: true}, nodes: []},
      }})),
      /supported line page/,
    );
  });

  it('names and links a cart line made with the old frame value as 5F', async () => {
    const id = 'gid://shopify/Cart/test?key=secret';
    const cart = await getCart(ENV, id, async () => response({cart: {
      id,
      checkoutUrl: 'https://checkout.opendrone.be/checkouts/cn/abc',
      totalQuantity: 1,
      cost: {subtotalAmount: {amount: '49.00', currencyCode: 'EUR'}, totalAmount: {amount: '49.00', currencyCode: 'EUR'}},
      lines: {pageInfo: {hasNextPage: false}, nodes: [{
        id: 'gid://shopify/CartLine/1?cart=a', quantity: 1, attributes: [],
        cost: {totalAmount: {amount: '49.00', currencyCode: 'EUR'}},
        merchandise: {
          id: 'gid://shopify/ProductVariant/5', title: '5" Freestyle', sku: 'OPENFRAME-5', image: null,
          selectedOptions: [{name: 'Model', value: '5" Freestyle'}], product: {title: 'OpenFrame', handle: 'openframe'},
        },
      }]},
    }}));
    const [line] = cart!.lines;
    assert.equal(line.merchandiseId, 'gid://shopify/ProductVariant/5');
    assert.equal(line.variantTitle, '5F');
    assert.deepEqual(line.selectedOptions, [{name: 'Model', value: '5F'}]);
  });

  it('reads a mixed-order line as its own promise and keeps the order wording apart', async () => {
    const id = 'gid://shopify/Cart/test?key=secret';
    const node = (attributes: Array<{key: string; value: string}>) => ({
      id: 'gid://shopify/CartLine/1?cart=a',
      quantity: 1,
      attributes,
      cost: {totalAmount: {amount: '1.00', currencyCode: 'EUR'}},
      merchandise: {
        id: 'gid://shopify/ProductVariant/1', title: 'Default Title', sku: 'A', image: null,
        selectedOptions: [], product: {title: 'A', handle: 'a'},
      },
    });
    const read = async (attributes: Array<{key: string; value: string}>) => (await getCart(ENV, id, async () => response({cart: {
      id,
      checkoutUrl: 'https://checkout.opendrone.be/checkouts/cn/abc',
      totalQuantity: 1,
      cost: {subtotalAmount: {amount: '1.00', currencyCode: 'EUR'}, totalAmount: {amount: '1.00', currencyCode: 'EUR'}},
      lines: {pageInfo: {hasNextPage: false}, nodes: [node(attributes)]},
    }})))!.lines[0];
    const mixed = await read([
      {key: 'Preorder', value: 'ships with the rest of this order by 31 March 2027'},
      {key: '_preorder_own', value: 'ships early November 2026'},
    ]);
    assert.equal(mixed.shipPromise, 'ships early November 2026');
    assert.equal(mixed.orderPromise, 'ships with the rest of this order by 31 March 2027');
    const plain = await read([{key: 'Preorder', value: 'ships early November 2026'}]);
    assert.equal(plain.shipPromise, 'ships early November 2026');
    assert.equal('orderPromise' in plain, false);
  });

  it('rejects malformed quantities and merchandise identities in cart responses', async () => {
    const id = 'gid://shopify/Cart/test?key=secret';
    await assert.rejects(
      getCart(ENV, id, async () => response({cart: {
        id,
        checkoutUrl: 'https://checkout.opendrone.be/checkouts/cn/abc',
        lines: {
          pageInfo: {hasNextPage: false},
          nodes: [{merchandise: {id: ''}, quantity: 0}],
        },
      }})),
      /invalid lines/,
    );
  });
  it('leaves a line Shopify emptied out of the cart and names it for removal', async () => {
    const id = 'gid://shopify/Cart/test?key=secret';
    const node = (n: number, quantity: number) => ({
      id: `gid://shopify/CartLine/${n}?cart=a`,
      quantity,
      attributes: [],
      cost: {totalAmount: {amount: '1.00', currencyCode: 'EUR'}},
      merchandise: {
        id: `gid://shopify/ProductVariant/${n}`, title: 'Default Title', sku: 'A', image: null,
        selectedOptions: [], product: {title: 'A', handle: 'a'},
      },
    });
    const cart = (await getCart(ENV, id, async () => response({cart: {
      id,
      checkoutUrl: 'https://checkout.opendrone.be/checkouts/cn/abc',
      totalQuantity: 1,
      cost: {subtotalAmount: {amount: '1.00', currencyCode: 'EUR'}, totalAmount: {amount: '1.00', currencyCode: 'EUR'}},
      lines: {pageInfo: {hasNextPage: false}, nodes: [node(1, 1), node(2, 0)]},
    }})))!;
    assert.deepEqual(cart.lines.map((l) => l.id), ['gid://shopify/CartLine/1?cart=a']);
    assert.deepEqual(cart.zeroLineIds, ['gid://shopify/CartLine/2?cart=a']);
  });

  it('sends only server-resolved merchandise ids and accepts an allowed checkout origin', async () => {
    let variables: Record<string, unknown> | undefined;
    const fetcher: typeof fetch = async (_input, init) => {
      variables = (JSON.parse(String(init?.body)) as {
        variables: Record<string, unknown>;
      }).variables;
      return response({
        cartCreate: {
          cart: {id: 'gid://shopify/Cart/test?key=secret', checkoutUrl: 'https://checkout.opendrone.be/checkouts/cn/abc', totalQuantity: 0, cost: {subtotalAmount: {amount: '0.0', currencyCode: 'EUR'}, totalAmount: {amount: '0.0', currencyCode: 'EUR'}}, lines: {pageInfo: {hasNextPage: false}, nodes: []}},
          userErrors: [],
          warnings: [],
        },
      });
    };
    const url = (await createCart(
      ENV,
      [{merchandiseId: 'gid://shopify/ProductVariant/1', quantity: 2}],
      fetcher,
    )).checkoutUrl;
    assert.equal(url, 'https://checkout.opendrone.be/checkouts/cn/abc');
    assert.deepEqual(variables, {input: {lines: [{
      merchandiseId: 'gid://shopify/ProductVariant/1', quantity: 2,
    }]}});
  });

  it('rejects checkout redirects to an unexpected host', async () => {
    const fetcher: typeof fetch = async () => response({
      cartCreate: {
        cart: {id: 'gid://shopify/Cart/test?key=secret', checkoutUrl: 'https://attacker.test/checkout', totalQuantity: 0, cost: {subtotalAmount: {amount: '0.0', currencyCode: 'EUR'}, totalAmount: {amount: '0.0', currencyCode: 'EUR'}}, lines: {pageInfo: {hasNextPage: false}, nodes: []}},
        userErrors: [], warnings: [],
      },
    });
    await assert.rejects(
      createCart(ENV, [{merchandiseId: 'gid://shopify/ProductVariant/1', quantity: 1}], fetcher),
      /unexpected origin/,
    );
  });

  it('rejects checkout URLs with credentials or a non-default port', async () => {
    for (const checkoutUrl of [
      'https://user:pass@checkout.opendrone.be/checkouts/x',
      'https://checkout.opendrone.be:8443/checkouts/x',
    ]) {
      const fetcher: typeof fetch = async () => response({
        cartCreate: {cart: {id: 'gid://shopify/Cart/test?key=secret', checkoutUrl, totalQuantity: 0, cost: {subtotalAmount: {amount: '0.0', currencyCode: 'EUR'}, totalAmount: {amount: '0.0', currencyCode: 'EUR'}}, lines: {pageInfo: {hasNextPage: false}, nodes: []}}, userErrors: [], warnings: []},
      });
      await assert.rejects(
        createCart(ENV, [{merchandiseId: 'gid://shopify/ProductVariant/1', quantity: 1}], fetcher),
        /unexpected origin/,
      );
    }
  });

  it('rejects Shopify cart warnings instead of silently adjusting lines', async () => {
    const fetcher: typeof fetch = async () => response({
      cartCreate: {
        cart: {id: 'gid://shopify/Cart/test?key=secret', checkoutUrl: 'https://checkout.opendrone.be/checkouts/cn/abc', totalQuantity: 0, cost: {subtotalAmount: {amount: '0.0', currencyCode: 'EUR'}, totalAmount: {amount: '0.0', currencyCode: 'EUR'}}, lines: {pageInfo: {hasNextPage: false}, nodes: []}},
        userErrors: [], warnings: [{message: 'Quantity adjusted'}],
      },
    });
    await assert.rejects(
      createCart(ENV, [{merchandiseId: 'gid://shopify/ProductVariant/1', quantity: 1}], fetcher),
      /cartCreate failed/,
    );
  });
});

describe('discount code warnings', () => {
  it('a dealer code slot that matches no line is not a cart failure; a line warning still is', async () => {
    const cartWith = (warnings: Array<{code: string; message: string}>) => async () => response({
      cartLinesAdd: {
        cart: {id: 'gid://shopify/Cart/test?key=secret', checkoutUrl: 'https://checkout.opendrone.be/checkouts/cn/abc', totalQuantity: 0, cost: {subtotalAmount: {amount: '0.0', currencyCode: 'EUR'}, totalAmount: {amount: '0.0', currencyCode: 'EUR'}}, lines: {pageInfo: {hasNextPage: false}, nodes: []}},
        userErrors: [], warnings,
      },
    });
    const lines = [{merchandiseId: 'gid://shopify/ProductVariant/1', quantity: 1}];
    const id = 'gid://shopify/Cart/test?key=secret';
    await addCartLines(ENV, id, lines, cartWith([
      {code: 'DISCOUNT_NOT_FOUND', message: 'Enter a valid discount code'},
      {code: 'DISCOUNT_NO_ENTITLED_LINE_ITEMS', message: 'The WS25-X-G3 discount code is not valid for the items in your cart'},
    ]) as typeof fetch);
    await assert.rejects(addCartLines(ENV, id, lines, cartWith([{code: 'MERCHANDISE_NOT_ENOUGH_STOCK', message: 'Quantity adjusted'}]) as typeof fetch), /cartLinesAdd failed/);
  });
});

describe('productRating', () => {
  it('reads the rating metafield JSON and the count', () => {
    assert.deepEqual(
      productRating('{"value":"4.7","scale_min":"1.0","scale_max":"5.0"}', '12'),
      {average: 4.7, count: 12},
    );
  });

  it('accepts a bare number, in case the app writes one', () => {
    assert.deepEqual(productRating('4.5', '3'), {average: 4.5, count: 3});
  });

  it('is null without reviews, with a zero count, or on junk', () => {
    assert.equal(productRating(undefined, undefined), null);
    assert.equal(productRating('{"value":"4.7"}', undefined), null);
    assert.equal(productRating('{"value":"4.7"}', '0'), null);
    assert.equal(productRating('not json', '5'), null);
    assert.equal(productRating('{"value":"0"}', '5'), null);
  });
});


describe('selected-country catalog prices', () => {
  it('uses a CountryCode variable and preserves Shopify CAD prices without local conversion', async () => {
    let sent:{query:string;variables:Record<string,unknown>}|null = null;
    const fetcher:typeof fetch=async(_input,init)=>{
      sent=JSON.parse(String(init?.body)) as {query:string;variables:Record<string,unknown>};
      return response({products:{pageInfo:{hasNextPage:false},nodes:[{
        handle:'openrx',title:'OpenRX',description:'',productType:'',featuredImage:null,images:{nodes:[]},
        variants:{pageInfo:{hasNextPage:false},nodes:[{
          id:'gid://shopify/ProductVariant/1',title:'Gemini',sku:'OPENRX-GEMINI',availableForSale:true,image:null,
          price:{amount:'61.42',currencyCode:'CAD'},compareAtPrice:{amount:'70.18',currencyCode:'CAD'},selectedOptions:[],
        }]},
      }]}});
    };
    const result=await fetchShopifyCatalog(ENV,fetcher,'CA');
    assert.match(sent!.query, /@inContext\(country: \$country\)/);
    assert.equal(sent!.variables.country,'CA');
    assert.equal(result.currency,'CAD');
    assert.equal(result.products[0].variants[0].price,61.42);
    assert.equal(result.products[0].variants[0].compare_price,70.18);
    assert.equal(result.prices_include_vat,false);
  });
});

describe('storefrontRequest timeout', () => {
  it('sends every request with an abort signal, so a stalled read fails instead of hanging', async () => {
    let signal: AbortSignal | null | undefined;
    const fetcher = (async (_url: string, init?: RequestInit) => {
      signal = init?.signal;
      return Response.json({data: {ok: true}});
    }) as typeof fetch;
    await storefrontRequest(ENV, '{ shop { name } }', {}, fetcher);
    assert.ok(signal instanceof AbortSignal);
  });
});


describe('storefront auth headers', () => {
  it('uses the public token when no private token is set', () => {
    const h = storefrontHeaders({...ENV, SHOPIFY_STOREFRONT_BUYER_IP: '203.0.113.7'});
    assert.equal(h['X-Shopify-Storefront-Access-Token'], ENV.SHOPIFY_STOREFRONT_TOKEN);
    assert.equal(h['Shopify-Storefront-Private-Token'], undefined);
    assert.equal(h['Shopify-Storefront-Buyer-IP'], undefined);
  });
  it('uses the private token with the buyer IP when set', () => {
    const h = storefrontHeaders({...ENV, SHOPIFY_STOREFRONT_PRIVATE_TOKEN: 'shpat_private', SHOPIFY_STOREFRONT_BUYER_IP: '203.0.113.7'});
    assert.equal(h['Shopify-Storefront-Private-Token'], 'shpat_private');
    assert.equal(h['Shopify-Storefront-Buyer-IP'], '203.0.113.7');
    assert.equal(h['X-Shopify-Storefront-Access-Token'], undefined);
  });
  it('omits the buyer IP header outside a request (cron)', () => {
    const h = storefrontHeaders({...ENV, SHOPIFY_STOREFRONT_PRIVATE_TOKEN: 'shpat_private'});
    assert.equal(h['Shopify-Storefront-Buyer-IP'], undefined);
  });
  it('copies the env per request and leaves the shared one untouched', () => {
    const shared = {...ENV};
    const req = new Request('https://opendrone.be/', {headers: {'CF-Connecting-IP': '198.51.100.4'}});
    const scoped = withStorefrontBuyerIp(shared, req);
    assert.equal((scoped as {SHOPIFY_STOREFRONT_BUYER_IP?: string}).SHOPIFY_STOREFRONT_BUYER_IP, '198.51.100.4');
    assert.equal((shared as {SHOPIFY_STOREFRONT_BUYER_IP?: string}).SHOPIFY_STOREFRONT_BUYER_IP, undefined);
    assert.equal(withStorefrontBuyerIp(shared, new Request('https://opendrone.be/')), shared);
  });
});
