/**
 * Turns a bank slip file into a picture (object URL) for the receipt JPG:
 * images are used as they are; a PDF's first page is drawn with pdf.js
 * (same set-up as the Delivery Challan print page). Browser only.
 * The caller revokes the URL when done.
 */
export async function bankSlipToImageUrl(file: Blob): Promise<string> {
  if (file.type !== "application/pdf") return URL.createObjectURL(file);

  const pdfjs = await import("pdfjs-dist");
  pdfjs.GlobalWorkerOptions.workerSrc = "/pdf.worker.min.js";
  const loadingTask = pdfjs.getDocument({ data: await file.arrayBuffer() });
  try {
    const document = await loadingTask.promise;
    const page = await document.getPage(1);
    const viewport = page.getViewport({ scale: 2 });
    const canvas = window.document.createElement("canvas");
    canvas.width = Math.floor(viewport.width);
    canvas.height = Math.floor(viewport.height);
    await page.render({ canvas, viewport }).promise;
    const blob = await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("Could not read the PDF bank slip."))), "image/png"));
    return URL.createObjectURL(blob);
  } finally {
    await loadingTask.destroy().catch(() => {});
  }
}
