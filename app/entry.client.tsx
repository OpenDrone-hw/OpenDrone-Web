import {HydratedRouter} from 'react-router/dom';
import {startTransition, StrictMode} from 'react';
import {hydrateRoot} from 'react-dom/client';
import {NonceProvider} from '~/lib/csp';

if (!window.location.origin.includes('webcache.googleusercontent.com')) {
  startTransition(() => {
    // Extract nonce from existing script tags
    const existingNonce =
      document.querySelector<HTMLScriptElement>('script[nonce]')?.nonce;

    hydrateRoot(
      document,
      <StrictMode>
        <NonceProvider value={existingNonce}>
          <HydratedRouter />
        </NonceProvider>
      </StrictMode>,
    );
  });
}

// Dev only: a content file changed that this page cannot take in place (studio/vite-plugin-studio.ts).
// The studio itself keeps what is being typed and never reloads.
if (import.meta.hot && !window.location.pathname.startsWith('/studio')) {
  import.meta.hot.on('studio:reload-page', () => window.location.reload());
}
