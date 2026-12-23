export function BowlFallback(){
 return <svg className="bowl-illustration" viewBox="0 0 320 240" aria-hidden="true">
  <ellipse cx="160" cy="205" rx="100" ry="14" fill="#24182c" opacity=".3"/>
  <path d="M45 108 Q58 198 160 201 Q262 198 275 108Z" fill="#e4a478"/>
  <path d="M63 142 Q160 189 257 142" fill="none" stroke="#bb7855" strokeWidth="5"/>
  <ellipse cx="160" cy="108" rx="115" ry="50" fill="#ffe0ad"/>
  <ellipse cx="160" cy="108" rx="103" ry="40" fill="#d49b46"/>
  {Array.from({length:35},(_,i)=>{const a=i*2.4,r=Math.sqrt((i+.5)/35);return <ellipse key={i} cx={160+91*r*Math.cos(a)} cy={108+32*r*Math.sin(a)} rx="7" ry="3" transform={`rotate(${i*31} ${160+91*r*Math.cos(a)} ${108+32*r*Math.sin(a)})`} fill={["#f9d88f","#e8643c","#57945b"][i%3]}/>})}
  <path d="M160 106 Q130 71 145 73 Q168 77 160 106 M160 106 Q190 72 181 93 Q175 108 160 106" fill="#377548"/>
 </svg>
}
