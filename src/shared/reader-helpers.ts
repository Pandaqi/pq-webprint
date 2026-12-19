export const isReaderUrlSource = (source: string): boolean => /^https?:\/\/\S+$/i.test(source.trim());

export const formatReaderClock = (minutes: number): string => `${Math.max(1, Math.ceil(minutes))} min read`;

export const clampProgress = (value: number): number =>
{
    if(!Number.isFinite(value)) { return 0; }
    return Math.max(0, Math.min(1, value));
};
