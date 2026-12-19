/* Browser download helper. Kept separate so the PDF writer itself works outside a document. */

export const downloadBlob = (blob: Blob, fileName: string): void =>
{
    if(typeof document === "undefined") { throw new Error("downloadBlob() needs a browser document"); }
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = fileName;
    link.rel = "noopener";
    document.body.appendChild(link);
    link.click();
    link.remove();
    // Give slow browsers time to start the download before the URL is revoked.
    setTimeout(() => URL.revokeObjectURL(url), 40000);
};
