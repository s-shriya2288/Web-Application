function e(e){let t=String(e??``);return/[",\n\r]/.test(t)?`"${t.replace(/"/g,`""`)}"`:t}function t(t,n,r=`\r
`){return[t,...n].map(t=>t.map(e).join(`,`)).join(r)}export{t};