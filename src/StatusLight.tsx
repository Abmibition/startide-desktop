export function StatusLight({color,label}:{color:'green'|'amber'|'red'|'gray'|'blue';label?:string}){
 return <i className={'status-light status-light-'+color} aria-hidden={label?undefined:true} role={label?'img':undefined} aria-label={label}/>;
}
