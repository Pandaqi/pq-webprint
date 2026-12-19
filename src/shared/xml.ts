export const escapeXml = (value: string): string =>
{
    return value
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&apos;");
};

export const xmlDeclaration = (encoding = "UTF-8"): string =>
{
    return `<?xml version="1.0" encoding="${encoding}"?>`;
};
