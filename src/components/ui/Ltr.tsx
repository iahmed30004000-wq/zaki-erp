import { Fragment } from 'react';

/** A sentence from the ERP or from a model: any run of Latin letters (a currency code, a code, a name typed in English) is set left-to-right inside it, so no English word sits loose in an Arabic line. */
export function Ltr({ text }: { text: string }) {
  const parts = text.split(/([A-Za-z][A-Za-z0-9._\-/]*)/);
  return (
    <>
      {parts.map((p, i) => (i % 2 === 1 ? <bdi key={i} dir="ltr" className="nw">{p}</bdi> : <Fragment key={i}>{p}</Fragment>))}
    </>
  );
}
