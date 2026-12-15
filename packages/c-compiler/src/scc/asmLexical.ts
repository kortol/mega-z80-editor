/** Shared lexical boundary for SCC text: quoted data and comments are opaque. */
export function splitSccComment(line:string):{code:string;comment:string}{
 let quote='';
 for(let i=0;i<line.length;i++){
  const c=line[i];
  if(quote){if(c==='\\')i++;else if(c===quote)quote='';continue;}
  if(c==='"'||(c==="'"&&!/[A-Za-z0-9_]/.test(line[i-1]??''))){quote=c;continue;}
  if(c===';')return {code:line.slice(0,i),comment:line.slice(i)};
 }
 return {code:line,comment:''};
}

export function mapSccCode(code:string,transform:(text:string)=>string):string{
 let result='',start=0;
 for(let i=0;i<code.length;i++){
  if(code[i]!=='"'&&(code[i]!=="'"||/[A-Za-z0-9_]/.test(code[i-1]??'')))continue;
  result+=transform(code.slice(start,i));const quote=code[i],first=i++;
  for(;i<code.length;i++){if(code[i]==='\\'){i++;continue;}if(code[i]===quote)break;}
  result+=code.slice(first,i+1);start=i+1;
 }
 return result+transform(code.slice(start));
}

/** A relocatable label denotes this statement's current location. */
export function anchorSccLocation(code:string,allocate:()=>string):{code:string;label?:string}{
 let label:string|undefined;
 const rewritten=mapSccCode(code,part=>part.replace(/(?<![A-Za-z0-9_@$])\$(?![A-Za-z0-9_@$])/g,()=>label??(label=allocate())));
 return {code:rewritten,...(label?{label}:{})};
}
