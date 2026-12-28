import { fileTypeFromExtension, FILE_TYPE } from "../lib/types";
import { unzipSync, strFromU8 } from "fflate";

async function ocr(input) {
  const { createWorker } = await import("tesseract.js");
  const origin = location.origin;
  const worker = await createWorker("eng", 1, {
    workerPath: origin + "/worker.min.js",
    corePath: origin + "/tesseract-core-lstm.wasm.js",
    langPath: origin,
    workerBlobURL: false,
  });
  try {
    return (await worker.recognize(input)).data.text;
  } finally {
    await worker.terminate();
  }
}
export async function extract(file, report) {
  if (file.size > 5 * 1024 * 1024) throw Error("File exceeds 5 MiB.");
  if (!/\.(pdf|md|txt|pptx|png|jpe?g|webp)$/i.test(file.name))
    throw Error("Unsupported file type.");
  const type = fileTypeFromExtension(file.name);
  if (type === FILE_TYPE.IMG) {
    const img = await createImageBitmap(file);
    const pixels = img.width * img.height;
    img.close();
    if (pixels > 12000000) throw Error("Use an image under 12 megapixels.");
    report("Reading image · English OCR");
    return ocr(file);
  }
  if (type === FILE_TYPE.PDF) {
    const pdf = await import("pdfjs-dist/build/pdf.mjs");
    pdf.GlobalWorkerOptions.workerSrc = "/pdf.worker.min.mjs";
    const task = pdf.getDocument({
      data: await file.arrayBuffer(),
      isEvalSupported: false,
      useWorkerFetch: false,
      maxImageSize: 12000000,
    });
    try {
      const doc = await task.promise;
      if (doc.numPages > 20) throw Error("Use a PDF with up to 20 pages.");
      const pages = [];
      for (let i = 1; i <= doc.numPages; i++) {
        report("Reading page " + i + " / " + doc.numPages);
        const page = await doc.getPage(i);
        const text = (await page.getTextContent()).items
          .map((t) => (t.str || "") + (t.hasEOL ? "\n" : " "))
          .join("")
          .trim();
        if (text) pages.push(text);
        else {
          const canvas = document.createElement("canvas"),
            viewport = page.getViewport({ scale: 1.5 });
          if (viewport.width * viewport.height > 6000000)
            throw Error("Page too large for OCR.");
          canvas.width = viewport.width;
          canvas.height = viewport.height;
          await page.render({ canvas, viewport }).promise;
          pages.push(await ocr(canvas));
        }
      }
      return pages.join("\n");
    } finally {
      await task.destroy();
    }
  }
  if (type === FILE_TYPE.PPTX) {
    let total = 0;
    const xml = unzipSync(new Uint8Array(await file.arrayBuffer()), {
      filter: (entry) => {
        if (
          !/^ppt\/(slides\/slide|notesSlides\/notesSlide)\d+\.xml$/.test(
            entry.name,
          )
        )
          return false;
        total += entry.originalSize;
        if (total > 5000000) throw Error("Slide text exceeds 5 MB.");
        return true;
      },
    });
    return Object.keys(xml)
      .sort((a, b) => a.localeCompare(b, "en", { numeric: true }))
      .map((name) => {
        const slide = new DOMParser().parseFromString(
          strFromU8(xml[name]),
          "application/xml",
        );
        return [...slide.getElementsByTagNameNS("*", "p")]
          .map((p) => p.textContent)
          .join("\n");
      })
      .join("\n");
  }
  return file.text();
}
