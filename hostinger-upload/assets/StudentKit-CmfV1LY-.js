import{a as e,n as t,t as n}from"./jsx-runtime-BVQXJMCF.js";var r=e(t(),1),i=n(),a=`
@keyframes ul-dash-float { 0%, 100% { transform: translateY(0); } 50% { transform: translateY(-9px); } }
@keyframes ul-dash-drift { 0%, 100% { transform: translate3d(0, 0, 0) rotate(var(--r, 0deg)); } 50% { transform: translate3d(var(--dx, 12px), var(--dy, -14px), 0) rotate(calc(var(--r, 0deg) + 6deg)); } }
.ul-dash-float { animation: ul-dash-float 7s ease-in-out infinite; }
.ul-dash-drift { transform: rotate(var(--r, 0deg)); animation: ul-dash-drift var(--dur, 24s) ease-in-out var(--delay, 0s) infinite; }
.ul-dash-rise { opacity: 0; transform: translateY(18px); transition: opacity 0.7s cubic-bezier(0.2, 0.8, 0.2, 1), transform 0.7s cubic-bezier(0.2, 0.8, 0.2, 1); transition-delay: var(--d, 0ms); }
.ul-dash-rise[data-in="true"] { opacity: 1; transform: none; }
@media (prefers-reduced-motion: reduce) {
  .ul-dash-float, .ul-dash-drift { animation: none; }
  .ul-dash-rise { opacity: 1; transform: none; transition: none; }
}
`;function o({delay:e=0,className:t=``,children:n}){let a=(0,r.useRef)(null),[o,s]=(0,r.useState)(()=>typeof IntersectionObserver>`u`);return(0,r.useEffect)(()=>{if(o)return;let e=a.current;if(!e)return;let t=new IntersectionObserver(([e])=>{e.isIntersecting&&(s(!0),t.disconnect())},{threshold:.08,rootMargin:`0px 0px -30px 0px`});return t.observe(e),()=>t.disconnect()},[o]),(0,i.jsx)(`div`,{ref:a,"data-in":o?`true`:`false`,style:{"--d":`${e}ms`},className:`ul-dash-rise ${t}`,children:n})}export{o as n,a as t};