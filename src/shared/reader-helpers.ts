export const isReaderUrlSource = (source: string): boolean => /^https?:\/\/\S+$/i.test(source.trim());

export const clampProgress = (value: number): number =>
{
    if(!Number.isFinite(value)) { return 0; }
    return Math.max(0, Math.min(1, value));
};
