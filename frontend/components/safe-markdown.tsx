import type {ReactNode} from "react";

function inline(text:string):ReactNode[]{
 return text.split(/(\*\*[^*]+\*\*)/g).map((part,i)=>part.startsWith("**")&&part.endsWith("**")?<strong key={i}>{part.slice(2,-2)}</strong>:part);
}
export function SafeMarkdown({text}:{text:string}){
 const lines=text.split("\n"), blocks:ReactNode[]=[];
 for(let i=0;i<lines.length;){
  const line=lines[i];
  if(!line.trim()){i++;continue}
  if(/^\s*[-*]\s+/.test(line)){
   const items:string[]=[];
   while(i<lines.length&&/^\s*[-*]\s+/.test(lines[i]))items.push(lines[i++].replace(/^\s*[-*]\s+/,""));
   blocks.push(<ul key={i}>{items.map((item,j)=><li key={j}>{inline(item)}</li>)}</ul>);continue;
  }
  if(line.includes("|")&&i+1<lines.length&&/^\s*\|?\s*:?-{3,}/.test(lines[i+1])){
   const cells=(s:string)=>s.trim().replace(/^\||\|$/g,"").split("|").map(c=>c.trim());
   const head=cells(line);i+=2;const rows:string[][]=[];
   while(i<lines.length&&lines[i].includes("|"))rows.push(cells(lines[i++]));
   blocks.push(<div className="markdown-table" key={i}><table><thead><tr>{head.map((c,j)=><th key={j}>{inline(c)}</th>)}</tr></thead><tbody>{rows.map((row,j)=><tr key={j}>{row.map((c,k)=><td key={k}>{inline(c)}</td>)}</tr>)}</tbody></table></div>);continue;
  }
  blocks.push(<p key={i}>{inline(line)}</p>);i++;
 }
 return <div className="safe-markdown">{blocks}</div>
}
