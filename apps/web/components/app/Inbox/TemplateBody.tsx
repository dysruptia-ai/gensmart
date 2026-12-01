import React from 'react';
import { templateSegments } from '@gensmart/shared';

/** El cuerpo de una plantilla con las variables en negrita (`{{nombre}}`). */
export default function TemplateBody({ text }: { text: string }) {
  return (
    <>
      {templateSegments(text).map((seg, i) =>
        seg.kind === 'text' ? <React.Fragment key={i}>{seg.text}</React.Fragment> : <b key={i}>{`{{${seg.name}}}`}</b>,
      )}
    </>
  );
}
