/* One-call printing: paginate, wait for the caller's hook, call window.print(), clean up after. */
import { paginate } from "./paginate";
import type { PagedDocument, PrintPagedOptions } from "./types";

export const printPaged = async (options: PrintPagedOptions): Promise<PagedDocument> =>
{
    const job = await paginate(options);

    if(options.onReady)
    {
        try { await options.onReady(job); }
        catch(error)
        {
            job.destroy();
            throw error;
        }
    }

    if(options.autoPrint === false) { return job; }
    if(typeof window === "undefined") { return job; }

    const cleanup = options.cleanupAfterPrint !== false;
    if(!cleanup)
    {
        window.print();
        return job;
    }

    const onAfterPrint = (): void =>
    {
        window.removeEventListener("afterprint", onAfterPrint);
        try { job.destroy(); }
        finally { options.onAfterPrint?.(); }
    };
    window.addEventListener("afterprint", onAfterPrint);
    try
    {
        window.print();
    }
    catch(error)
    {
        window.removeEventListener("afterprint", onAfterPrint);
        job.destroy();
        throw error;
    }
    return job;
};
