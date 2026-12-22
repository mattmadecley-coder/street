// Only used after explicit admin interaction. This does not resolve DNS or fetch URLs.
// The server never gets these source links as image-fetch targets.
export function previewableReviewSources(value:string):string[]{
 const links=value.split(";").map(s=>s.trim()).filter(Boolean);
 if(!links.length||links.length>4)throw new Error("Enter one to four HTTPS image references.");
 return links.map(link=>{
  if(link.length>2048||/\s/.test(link))throw new Error("Invalid HTTPS source link.");
  const url=new URL(link);
  const host=url.hostname.toLowerCase().replace(/\.$/,"");
  if(url.protocol!=="https:"||url.username||url.password||url.port||!host.includes(".")||host.includes(":")||/^[\d.]+$/.test(host)||/(^|\.)(localhost|local|internal|test|example|invalid|onion)$/.test(host))throw new Error("Use an ordinary public HTTPS image URL.");
  return url.href;
 })
}
