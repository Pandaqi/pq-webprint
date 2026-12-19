export interface StyleSourceObject
{
    url?: string;
    css?: string;
    media?: string;
    baseUrl?: string;
}

export type StyleSource = string | StyleSourceObject;

export interface ResolvedStyleSheet
{
    css: string;
    baseUrl: string;
    source?: string;
}
