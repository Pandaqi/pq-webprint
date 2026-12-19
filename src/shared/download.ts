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
    setTimeout(() => URL.revokeObjectURL(url), 40000);
};
