/* Waiting for fonts and images before measuring, with timeouts so a broken asset never blocks print. */

export const waitForFonts = async (timeoutMs = 2000): Promise<void> =>
{
    const fonts = (typeof document !== "undefined" ? (document as any).fonts : undefined);
    if(!fonts?.ready) { return; }
    await Promise.race([
        Promise.resolve(fonts.ready).catch(() => undefined),
        new Promise<void>((resolve) => setTimeout(resolve, Math.max(0, timeoutMs))),
    ]);
};

export const waitForImages = async (root: ParentNode, timeoutMs = 10000): Promise<void> =>
{
    const images = Array.from(root.querySelectorAll("img")) as HTMLImageElement[];
    if(images.length === 0) { return; }

    const deadline = Date.now() + Math.max(0, timeoutMs);
    await Promise.all(images.map((image) =>
    {
        if(image.complete) { return Promise.resolve(); }
        return new Promise<void>((resolve) =>
        {
            let settled = false;
            const finish = (): void => { if(settled) { return; } settled = true; image.removeEventListener("load", finish); image.removeEventListener("error", finish); resolve(); };
            image.addEventListener("load", finish, { once: true });
            image.addEventListener("error", finish, { once: true });
            const remaining = Math.max(0, deadline - Date.now());
            setTimeout(finish, remaining);
        });
    }));
};
