import { segments, stripBidiControls } from 'bidi-kit';
export function Bidi({ text }: { text: string }) {
  return (
    <>
      {segments(stripBidiControls(text)).map((part, i) => (
        <bdi key={i} dir={part.dir} lang={part.dir === 'rtl' ? 'ar' : 'fr'}>
          {part.text}
        </bdi>
      ))}
    </>
  );
}
