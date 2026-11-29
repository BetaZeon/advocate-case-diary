export declare const BASE_DIRECTIVES: string[];
export declare function extractInlineScripts(html: string): string[];
export declare function hashSource(text: string): string;
export declare function routeKey(relPath: string): string;
export declare function buildCsp(hashes: string[]): string;
export declare function generateHeaders(outDir: string): Record<string, { 'Content-Security-Policy': string }>;
