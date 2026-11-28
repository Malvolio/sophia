import { reconstruct, type Fragment, transcriptText } from "./transcript";
import { Button } from "@/components/ui/button";

export function Transcript({ fragments, assistantLabel = "Consultant", filename = "transcript.txt" }: { fragments: ReadonlyArray<Fragment>; assistantLabel?: string; filename?: string }) {
  const rows = reconstruct(fragments);
  const download = () => {
    const url = URL.createObjectURL(new Blob([transcriptText(fragments, assistantLabel)], { type: "text/plain;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = url; link.download = filename; link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  return <section aria-labelledby="transcript-title" className="transcript">
    <div className="flex flex-wrap items-center justify-between gap-4 border-b border-stone-200 pb-6">
      <h2 id="transcript-title" className="font-serif text-3xl">Your conversation</h2>
      {rows.length > 0 && <Button variant="outline" onClick={download}>Download transcript</Button>}
    </div>
    <p className="mt-5 text-sm text-stone-500">Kept only in this tab. Download it before refreshing or starting over.</p>
    {rows.length === 0 ? <p className="py-10 text-stone-500">No speech transcript was received.</p> :
      <ol className="mt-9 space-y-8">{rows.map((row) => <li key={row.id}>
        <p className="mb-2 text-xs font-semibold uppercase tracking-widest text-teal-800">{row.speaker === "assistant" ? assistantLabel : "You"}</p>
        <p className="whitespace-pre-wrap text-lg leading-relaxed text-stone-700">{row.text}</p>
      </li>)}</ol>}
    <p className="mt-10 text-xs leading-relaxed text-stone-500">Speech can overlap. Paragraphs group timed transcript fragments and may not correspond to complete turns or exactly what was heard.</p>
  </section>;
}
