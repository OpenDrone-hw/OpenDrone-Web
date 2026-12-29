import {useState} from 'react';
import {BatteryArt, DrawnFlow, PropsOffArt, UsbArt} from '~/components/Drawn';
import {GuideText} from '~/components/GuideText';
import {copyText} from '~/lib/copy';
import {BOARD_NAMES, type Guide, type GuideStep, type Trouble} from '~/lib/guides';

const t = (key: string) => copyText(`guides.${key}`) ?? '';

/** A line to type, with a copy button. */
function Code({value}: {value: string}) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
    } catch {
      // No clipboard access: the line stays selectable.
    }
  };
  return (
    <div className="gd-code">
      <pre>
        <code>{value}</code>
      </pre>
      <button type="button" onClick={() => void copy()} onBlur={() => setCopied(false)} aria-live="polite">
        {copied ? t('copied') : t('copy')}
      </button>
    </div>
  );
}

const BOOT = [
  {size: '30x30', line: 'boot_30'},
  {size: '20x20', line: 'boot_20'},
] as const;

/** Where the BOOT button is: the real boards, the button in the middle of each photo. */
function BootButton() {
  return (
    <div className="gd-boot">
      {BOOT.map((b) => (
        <figure key={b.size}>
          <span className="gd-boot-photo">
            <img src={`/guide-photos/boot-${b.size}.webp`} alt={t(b.line)} width={640} height={480} loading="lazy" decoding="async" />
            <span className="gd-boot-ring" aria-hidden="true" />
          </span>
          <figcaption>{t(b.line)}</figcaption>
        </figure>
      ))}
    </div>
  );
}

function Step({step, n}: {step: GuideStep; n: number}) {
  return (
    <li id={`step-${n}`} className="gd-step">
      <span className="gd-step-num" aria-hidden="true">
        {n}
      </span>
      <div className="gd-step-do">
        <h3>{step.title}</h3>
        {step.text.map((p) => (
          <p key={p}>
            <GuideText value={p} />
          </p>
        ))}
      </div>
      {step.code || step.see ? (
        <div className="gd-step-see">
          {step.code ? <Code value={step.code} /> : null}
          {step.see ? (
            <p>
              <span className="gd-see-label">{t('see_label')}</span> <GuideText value={step.see} />
            </p>
          ) : null}
        </div>
      ) : null}
      {step.noDrive ? (
        <div className="gd-step-else">
          <p>
            <GuideText value={step.noDrive} />
          </p>
          <BootButton />
        </div>
      ) : null}
    </li>
  );
}

function Answer({item}: {item: Trouble}) {
  return (
    <details className="po-faq-item">
      <summary>
        <span>
          <GuideText value={item.problem} />
        </span>
      </summary>
      {item.fix.map((p) => (
        <p key={p}>
          <GuideText value={p} />
        </p>
      ))}
      {item.names ? (
        <div className="gd-names">
          <table className="data-table">
            <thead>
              <tr>
                <th scope="col">{t('names_size')}</th>
                <th scope="col">{t('names_from')}</th>
                <th scope="col">
                  <code>board_name</code>
                </th>
                <th scope="col">
                  <code>manufacturer_id</code>
                </th>
              </tr>
            </thead>
            <tbody>
              {BOARD_NAMES.map((b) => (
                <tr key={b.name}>
                  <td>{b.size}</td>
                  <td>{b.from}</td>
                  <td>
                    <code>{b.name}</code>
                  </td>
                  <td>
                    <code>{b.maker}</code>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
      {item.code ? <Code value={item.code} /> : null}
    </details>
  );
}

/** The steps of a guide and what to do when one goes wrong, under the page's hero. */
export function GuideSteps({guide}: {guide: Guide}) {
  return (
    <>
      <section className="gd-section" aria-labelledby="steps">
        <h2 id="steps" className="chapter-title">
          {t('steps_heading')}
        </h2>
        <ol className="gd-steps">
          {guide.steps.map((step, i) => (
            <Step key={step.title} step={step} n={i + 1} />
          ))}
        </ol>
      </section>
      <section className="gd-section" aria-labelledby="trouble">
        <h2 id="trouble" className="chapter-title">
          {t('trouble_heading')}
        </h2>
        <div className="gd-trouble">
          {guide.trouble.map((item) => (
            <Answer key={item.problem} item={item} />
          ))}
        </div>
      </section>
    </>
  );
}

/** What you need and the safety line, in the hero of a guide. */
export function GuideNeeds({guide}: {guide: Guide}) {
  return (
    <>
      <div className="gd-safety">
        <DrawnFlow
          small
          steps={[
            {key: 'props', art: <PropsOffArt />, title: t('safety_props')},
            {key: 'battery', art: <BatteryArt />, title: t('safety_battery')},
            {key: 'usb', art: <UsbArt />, title: t('safety_usb')},
          ]}
        />
        <p><GuideText value={guide.safety} /></p>
      </div>
      <div className="gd-need">
        <p>{t('you_need_heading')}</p>
        <ul>
          {guide.need.map((item) => (
            <li key={item}>{item}</li>
          ))}
        </ul>
      </div>
    </>
  );
}
