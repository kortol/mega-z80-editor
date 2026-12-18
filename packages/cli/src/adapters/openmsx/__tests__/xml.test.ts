import { escapeXml, OpenMsxXmlMessage, OpenMsxXmlReader, tclCommand, tclWord } from "../xml";

test("all UTF-8 byte boundaries, mixed updates/logs/replies, entities, CDATA and empty messages", () => {
  const xml = Buffer.from('<?xml version="1.0" encoding="UTF-8"?><openmsx-output><!--ok--><update type="status" name="cpu">suspended</update><log level=\'info\'>日本語 &amp; &lt; &#x1f600; &#65;<![CDATA[<raw>&]]></log><reply result="ok"/><reply result="nok">a &quot;quote&quot; &apos;x&apos;</reply></openmsx-output>');
  for (let boundary = 1; boundary < xml.length; boundary++) {
    const messages: OpenMsxXmlMessage[] = [], parser = new OpenMsxXmlReader(message => messages.push(message));
    parser.push(xml.subarray(0, boundary)); parser.push(xml.subarray(boundary)); parser.end();
    expect(messages.map(message => message.tag)).toEqual(["update", "log", "reply", "reply"]);
    expect(messages[1].text).toBe("日本語 & < 😀 A<raw>&");
    expect(messages[2].text).toBe(""); expect(messages[3].text).toBe('a "quote" \'x\'');
  }
});

test("one-byte stream chunks retain XML state and decode entities only once", () => {
  const messages: OpenMsxXmlMessage[] = [], parser = new OpenMsxXmlReader(message => messages.push(message));
  for (const byte of Buffer.from('<openmsx-output><reply result="ok">日本語 &amp;lt;</reply></openmsx-output>')) parser.push(Buffer.from([byte]));
  parser.end(); expect(messages[0].text).toBe("日本語 &lt;");
});

test("bounded frames permit many messages in one chunk and reject cumulative/encoded oversize", () => {
  const messages: OpenMsxXmlMessage[] = [], parser = new OpenMsxXmlReader(message => messages.push(message), 64);
  parser.push(Buffer.from('<openmsx-output>' + '<reply result="ok">x</reply>'.repeat(100) + '</openmsx-output>'));
  parser.end(); expect(messages.length).toBe(100);
  const huge = new OpenMsxXmlReader(() => {}, 64);
  huge.push(Buffer.from('<openmsx-output><reply result="ok">'));
  expect(() => huge.push(Buffer.from("&amp;".repeat(10) + "</reply>"))).toThrow(/limit/);
  const partial = new OpenMsxXmlReader(() => {}, 64);
  expect(() => partial.push(Buffer.from('<openmsx-output><reply result="ok">' + 'x'.repeat(65)))).toThrow(/limit/);
});

test.each([
  '<!DOCTYPE x [<!ENTITY a "bad">]>', '<reply result="ok">&unknown;</reply>', '<reply result="ok">&#0;</reply>',
  '<reply result="ok">&#xD800;</reply>', '<reply result="ok">&#x110000;</reply>', '<reply result="ok"><log/></reply>',
  '<reply result="ok"></log>', '<reply result="ok" result="nok"/>', '<reply result=bad/>',
  '<reply result="ok">bad\x00</reply>', '<reply result="ok">]]></reply>', '<unexpected/>',
])("invalid/unsupported XML is diagnosed: %s", xml => {
  const parser = new OpenMsxXmlReader(() => {});
  expect(() => parser.push(Buffer.from('<openmsx-output>' + xml))).toThrow();
});

test("truncation, second root and data outside messages are rejected", () => {
  const partial = new OpenMsxXmlReader(() => {}); partial.push(Buffer.from('<openmsx-output><reply result="ok">a'));
  expect(() => partial.end()).toThrow(/Truncated/);
  expect(() => new OpenMsxXmlReader(() => {}).push(Buffer.from('<openmsx-output></openmsx-output><openmsx-output>'))).toThrow(/root/);
  expect(() => new OpenMsxXmlReader(() => {}).push(Buffer.from('noise<openmsx-output>'))).toThrow(/outside/);
});

test("XML escaping and Tcl words preserve metacharacters as data", () => {
  expect(escapeXml('&<>"\'')).toBe('&amp;&lt;&gt;&quot;&apos;');
  expect(() => escapeXml('\0')).toThrow();
  expect(tclWord('a"$x[exit]\\\n\r\t{}')).toBe('"a\\"\\$x\\[exit\\]\\\\\\n\\r\\t{}"');
  expect(tclCommand("debug", "remove_bp", "bp 1")).toBe('"debug" "remove_bp" "bp 1"');
});
