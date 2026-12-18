export type OpenMsxXmlMessage = {
    tag: "reply" | "update" | "log";
    attributes: Record<string, string>;
    text: string;
};
export declare function escapeXml(text: string): string;
/** Bounded parser for the openMSX control schema: one root and flat text messages.
 * No DTD/entity expansion, arbitrary nested XML, or permissive regex recovery. */
export declare class OpenMsxXmlReader {
    private readonly receive;
    private readonly limit;
    private readonly decoder;
    private buffer;
    private opened;
    private ended;
    private frameBytes;
    private current?;
    constructor(receive: (message: OpenMsxXmlMessage) => void, limit?: number);
    push(chunk: Buffer): void;
    private checkLimit;
    end(): void;
}
/** Tcl double-quoted words: substitution is disabled for every caller-supplied word. */
export declare function tclWord(value: string | number): string;
export declare function tclCommand(...words: Array<string | number>): string;
