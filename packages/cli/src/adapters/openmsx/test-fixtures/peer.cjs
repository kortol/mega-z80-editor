/* A deliberately independent test peer; it recognizes only test control messages. */
const encode = value => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
const decode = value => value.replace(/&(amp|lt|gt|quot|apos);/g, (_, name) => ({ amp:'&', lt:'<', gt:'>', quot:'"', apos:"'" })[name]);
let carry = '', busy = false;
process.stdout.write('<openmsx-output><log level="info">startup</log>');
process.stdin.on('data', chunk => {
  carry += chunk;
  if (carry.startsWith('<openmsx-control>')) carry = carry.slice('<openmsx-control>'.length);
  let match;
  while ((match = /^\s*<command>([\s\S]*?)<\/command>/.exec(carry))) {
    carry = carry.slice(match[0].length); const command = decode(match[1]);
    if (command === 'wait') continue;
    if (command === 'crash') process.exit(17);
    if (command === 'truncated') { process.stdout.write('<reply result="ok">partial', () => process.exit(0)); return; }
    if (command === 'bad') { process.stdout.write('<reply result="ok">&invalid;</reply>'); continue; }
    if (command === 'oversize') { process.stdout.write('<reply result="ok">' + 'x'.repeat(4096)); continue; }
    if (command === 'nok') { process.stdout.write('<reply result="nok">bad command</reply>'); continue; }
    if (command === 'exit') { process.stdout.write('<reply result="ok"></reply></openmsx-output>', () => process.exit(0)); return; }
    if (busy) { process.stdout.write('<reply result="nok">commands not serialized</reply>'); continue; }
    busy = true;
    setTimeout(() => {
      const response = Buffer.from('<update type="status" name="cpu">suspended</update><log level="info">日本語</log><reply result="ok">' + encode(command) + '</reply>');
      const split = response.indexOf(Buffer.from('日本語')) + 1;
      process.stdout.write(response.subarray(0, split));
      setImmediate(() => { busy = false; process.stdout.write(response.subarray(split)); });
    }, 10);
  }
});
