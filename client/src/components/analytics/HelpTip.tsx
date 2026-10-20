export default function HelpTip({ text }: { text: string }) {
  return (
    <span
      className="ai-help"
      tabIndex={0}
      aria-label={`Definición del indicador: ${text}`}
      title={text}
    >
      ⓘ
    </span>
  );
}
