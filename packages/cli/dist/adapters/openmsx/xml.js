"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.OpenMsxXmlReader = void 0;
exports.escapeXml = escapeXml;
exports.tclWord = tclWord;
exports.tclCommand = tclCommand;
const node_string_decoder_1 = require("node:string_decoder");
function validCharacter(code) {
    return code === 9 || code === 10 || code === 13 || (code >= 32 && code <= 0xD7FF) ||
        (code >= 0xE000 && code <= 0xFFFD) || (code >= 0x10000 && code <= 0x10FFFF);
}
function checkCharacters(text) {
    for (const char of text)
        if (!validCharacter(char.codePointAt(0)))
            throw new Error("Invalid XML character");
    return text;
}
function escapeXml(text) {
    return checkCharacters(text).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;");
}
function decodeXml(text) {
    if (/&(?!amp;|lt;|gt;|quot;|apos;|#\d+;|#x[\da-fA-F]+;)/.test(text))
        throw new Error("Invalid XML entity");
    return checkCharacters(text.replace(/&(amp|lt|gt|quot|apos|#\d+|#x[\da-fA-F]+);/g, (_, name) => {
        const named = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
        if (named[name])
            return named[name];
        const code = name.startsWith("#x") ? parseInt(name.slice(2), 16) : Number(name.slice(1));
        if (!validCharacter(code))
            throw new Error("Invalid XML character reference");
        return String.fromCodePoint(code);
    }));
}
/** Bounded parser for the openMSX control schema: one root and flat text messages.
 * No DTD/entity expansion, arbitrary nested XML, or permissive regex recovery. */
class OpenMsxXmlReader {
    receive;
    limit;
    decoder = new node_string_decoder_1.StringDecoder("utf8");
    buffer = "";
    opened = false;
    ended = false;
    frameBytes = 0;
    current;
    constructor(receive, limit = 1024 * 1024) {
        this.receive = receive;
        this.limit = limit;
        if (!Number.isSafeInteger(limit) || limit < 1)
            throw new Error("Invalid XML frame limit");
    }
    push(chunk) {
        this.buffer += this.decoder.write(chunk);
        // Bound a single frame, allowing many small messages in the same chunk.
        while (this.buffer.length) {
            const start = this.buffer.indexOf("<");
            if (start < 0) {
                this.checkLimit();
                return;
            }
            if (start) {
                const text = this.buffer.slice(0, start);
                this.buffer = this.buffer.slice(start);
                if (this.current) {
                    this.frameBytes += Buffer.byteLength(text);
                    this.checkLimit(false);
                    if (text.includes("]]>"))
                        throw new Error("Invalid XML text");
                    this.current.text += decodeXml(text);
                }
                else if (text.trim())
                    throw new Error("Text outside XML message");
            }
            this.checkLimit(false);
            if (this.buffer.startsWith("<!--")) {
                const end = this.buffer.indexOf("-->", 4);
                if (end < 0) {
                    this.checkLimit();
                    return;
                }
                if (Buffer.byteLength(this.buffer.slice(0, end + 3)) > this.limit)
                    throw new Error("XML frame exceeds limit");
                if (this.buffer.slice(4, end).includes("--"))
                    throw new Error("Invalid XML comment");
                if (this.current) {
                    this.frameBytes += Buffer.byteLength(this.buffer.slice(0, end + 3));
                    this.checkLimit(false);
                }
                this.buffer = this.buffer.slice(end + 3);
                continue;
            }
            if (this.buffer.startsWith("<![CDATA[")) {
                if (!this.current)
                    throw new Error("CDATA outside XML message");
                const end = this.buffer.indexOf("]]>", 9);
                if (end < 0) {
                    this.checkLimit();
                    return;
                }
                this.frameBytes += Buffer.byteLength(this.buffer.slice(0, end + 3));
                this.checkLimit(false);
                this.current.text += checkCharacters(this.buffer.slice(9, end));
                this.buffer = this.buffer.slice(end + 3);
                continue;
            }
            if (this.buffer.startsWith("<?")) {
                const end = this.buffer.indexOf("?>", 2);
                if (end < 0) {
                    this.checkLimit();
                    return;
                }
                if (this.opened || !/^<\?xml\s+version=["']1\.0["'](?:\s+encoding=["']UTF-8["'])?\s*\?>$/i.test(this.buffer.slice(0, end + 2)))
                    throw new Error("Invalid XML declaration");
                this.buffer = this.buffer.slice(end + 2);
                continue;
            }
            // A split '<!' prefix must be retained until it can be classified.
            if (["<!--", "<![CDATA["].some(prefix => prefix.startsWith(this.buffer)))
                return;
            let quote = "", end = -1;
            for (let index = 1; index < this.buffer.length; index++) {
                const char = this.buffer[index];
                if (quote) {
                    if (char === quote)
                        quote = "";
                }
                else if (char === '"' || char === "'")
                    quote = char;
                else if (char === ">") {
                    end = index;
                    break;
                }
            }
            if (end < 0) {
                this.checkLimit();
                return;
            }
            const token = this.buffer.slice(0, end + 1);
            this.buffer = this.buffer.slice(end + 1);
            if (Buffer.byteLength(token) > this.limit)
                throw new Error("XML frame exceeds limit");
            if (token === "<openmsx-output>" && !this.opened && !this.ended) {
                this.opened = true;
                continue;
            }
            if (token === "</openmsx-output>" && this.opened && !this.current && !this.ended) {
                this.ended = true;
                continue;
            }
            if (!this.opened || this.ended)
                throw new Error("Invalid openMSX XML root");
            const close = /^<\/(reply|update|log)\s*>$/.exec(token);
            if (close) {
                if (this.current?.tag !== close[1])
                    throw new Error("Mismatched XML closing tag");
                this.frameBytes += Buffer.byteLength(token);
                this.checkLimit(false);
                const message = this.current;
                this.current = undefined;
                this.frameBytes = 0;
                this.receive(message);
                continue;
            }
            const open = /^<(reply|update|log)(\s[\s\S]*?)?\s*(\/?)>$/.exec(token);
            if (!open || this.current)
                throw new Error("Unsupported or nested openMSX XML element");
            const attributes = Object.create(null);
            let remaining = open[2] ?? "";
            while (remaining.trim()) {
                const attribute = /^\s+([A-Za-z_][\w:.-]*)\s*=\s*(?:"([^"<]*)"|'([^'<]*)')/.exec(remaining);
                if (!attribute || Object.hasOwn(attributes, attribute[1]))
                    throw new Error("Invalid/duplicate XML attribute");
                attributes[attribute[1]] = decodeXml(attribute[2] ?? attribute[3]);
                remaining = remaining.slice(attribute[0].length);
            }
            const message = { tag: open[1], attributes, text: "" };
            if (open[3])
                this.receive(message);
            else {
                this.current = message;
                this.frameBytes = Buffer.byteLength(token);
            }
        }
    }
    checkLimit(includeBuffer = true) {
        if ((includeBuffer ? Buffer.byteLength(this.buffer) : 0) + this.frameBytes > this.limit)
            throw new Error("XML frame exceeds limit");
    }
    end() {
        this.buffer += this.decoder.end();
        if (this.buffer.trim() || this.current || !this.ended)
            throw new Error("Truncated openMSX XML stream");
    }
}
exports.OpenMsxXmlReader = OpenMsxXmlReader;
/** Tcl double-quoted words: substitution is disabled for every caller-supplied word. */
function tclWord(value) {
    return '"' + String(value).replace(/[\\"$\[\]\n\r\t]/g, char => ({ "\n": "\\n", "\r": "\\r", "\t": "\\t" }[char] ?? "\\" + char)) + '"';
}
function tclCommand(...words) { return words.map(tclWord).join(" "); }
