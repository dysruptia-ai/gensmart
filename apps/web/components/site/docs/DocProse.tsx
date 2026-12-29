import Image from 'next/image';
import RichText from '@/components/site/RichText';
import { siteT } from '@/lib/site-i18n';
import type { SiteLanguage } from '@/lib/site-routes';
import type { DocBlock } from './docsData';
import { DocChapters, DocVideo, DocVideoProvider } from './DocVideo';
import styles from './DocProse.module.css';

interface DocProseProps {
  body: readonly DocBlock[];
  lang: SiteLanguage;
}

const LIST_CLASS = { plain: styles.plain, check: styles.check, fix: styles.fix } as const;

/** Título de la sección donde está el bloque: nombre accesible de las tablas. */
function headingBefore(body: readonly DocBlock[], index: number, lang: SiteLanguage): string | undefined {
  const heading = body.slice(0, index).findLast((b) => b.kind === 'h2');
  return heading?.kind === 'h2' ? heading.text[lang] : undefined;
}

/** Cuerpo de una guía (design/web: `docProse`): todo el texto en el HTML del servidor. */
export default function DocProse({ body, lang }: DocProseProps) {
  const t = siteT(lang);
  return (
    <DocVideoProvider>
      <div className={styles.prose}>
        {body.map((block, i) => {
          switch (block.kind) {
            case 'p':
              return (
                <p key={i}>
                  <RichText text={block.text[lang]} />
                </p>
              );
            case 'h2':
              return (
                <h2 key={i} id={block.id[lang]}>
                  {block.text[lang]}
                </h2>
              );
            case 'note':
              return (
                <aside key={i} className={styles.note} aria-label={t('site.docs.guide.note')}>
                  <span className={styles.noteTag} aria-hidden="true">
                    {t('site.docs.guide.noteTag')}
                  </span>
                  <p>
                    <RichText text={block.text[lang]} />
                  </p>
                </aside>
              );
            case 'steps':
              return (
                <ol key={i} className={styles.steps}>
                  {block.items.map((item, j) => (
                    <li key={j}>
                      <div>
                        <RichText text={item[lang]} />
                      </div>
                    </li>
                  ))}
                </ol>
              );
            case 'list':
              return (
                <ul key={i} className={LIST_CLASS[block.variant]}>
                  {block.items.map((item, j) => (
                    <li key={j}>
                      <RichText text={item[lang]} />
                    </li>
                  ))}
                </ul>
              );
            case 'image':
              return (
                <Image
                  key={i}
                  src={block.src[lang]}
                  alt={block.alt[lang]}
                  width={block.width}
                  height={block.height}
                  sizes="(max-width: 900px) 100vw, 720px"
                  className={styles.image}
                />
              );
            case 'table':
              return (
                // Se desplaza sola en pantallas angostas: enfocable para moverla con el teclado
                <div key={i} className={styles.tableWrap} role="region" aria-label={headingBefore(body, i, lang)} tabIndex={0}>
                  <table>
                    <thead>
                      <tr>
                        {block.head.map((cell, j) => (
                          <th key={j} scope="col">
                            {cell[lang]}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {block.rows.map((row, r) => (
                        <tr key={r}>
                          {row.map((cell, j) =>
                            j === 0 ? (
                              <th key={j} scope="row">
                                {cell[lang]}
                              </th>
                            ) : (
                              <td key={j}>{cell[lang]}</td>
                            )
                          )}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              );
            case 'video':
              return (
                <DocVideo key={i} videoId={block.videoId} title={block.title[lang]} caption={block.caption[lang]} />
              );
            case 'chapters':
              return (
                <DocChapters
                  key={i}
                  videoId={block.videoId}
                  items={block.items.map((item) => ({ start: item.start, title: item.title[lang] }))}
                />
              );
          }
        })}
      </div>
    </DocVideoProvider>
  );
}
