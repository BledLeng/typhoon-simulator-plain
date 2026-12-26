import {say} from './i18n.js';

// Public identifiers only. Never store payment credentials here. A QR must be
// approved by its issuer for online sharing. Nothing is sent on opening the sheet.
export const support = {
  afdian: 'bledleng', // creator slug from https://ifdian.net/a/<slug>
  paypal: '',       // public handle from https://paypal.me/<handle>
  wechat: {},       // e.g. {open:'support-wechat.png', 6:'support-wechat-6.png'}
  alipay: {}
};

const yuan=[6,12,30];
const dollars=[2,5,10];
const qrFile=value=>typeof value==='string' && /^support-[a-z0-9-]+\.png$/.test(value);
export function channels(settings){
  const items=[];
  for(const id of ['wechat','alipay']){
    const images=settings[id]||{};
    const amounts=yuan.filter(n=>qrFile(images[n])||qrFile(images.open));
    if(amounts.length)items.push({id,amounts,image:n=>qrFile(images[n])?images[n]:images.open,
      fixed:n=>qrFile(images[n])});
  }
  if(typeof settings.afdian==='string'&&/^[a-zA-Z0-9_-]{1,80}$/.test(settings.afdian))
    items.push({id:'afdian',url:()=>'https://ifdian.net/a/'+settings.afdian});
  if(typeof settings.paypal==='string'&&/^[a-zA-Z0-9]{1,20}$/.test(settings.paypal))
    items.push({id:'paypal',amounts:dollars,url:n=>dollars.includes(n)?
      'https://paypal.me/'+settings.paypal+'/'+n+'USD':null});
  return items;
}

export function showSupport(body){
  const items=channels(support);
  if(!items.length)return;
  const names={wechat:say('微信赞赏','WeChat'),alipay:say('支付宝','Alipay'),afdian:say('爱发电','Afdian'),paypal:'PayPal'};
  const methods=document.createElement('div'),detail=document.createElement('div');
  methods.className='coffee-options';
  detail.className='coffee-detail';
  if(items.length>1)body.append(methods);
  body.append(detail);
  const button=(label,fn)=>Object.assign(document.createElement('button'),{textContent:label,type:'button',onclick:fn});
  const select=(group,index)=>Array.from(group.children).forEach((el,i)=>el.setAttribute('aria-pressed',i===index));
  function choose(item,i){
    select(methods,i);
    detail.replaceChildren();
    const amounts=document.createElement('div'),result=document.createElement('div');
    amounts.className='coffee-options';
    result.setAttribute('aria-live','polite');
    if(item.amounts)detail.append(amounts);
    detail.append(result);
    function amount(n,index){
      select(amounts,index);
      result.replaceChildren();
      const note=document.createElement('small');
      if(item.image){
        const img=new Image();
        img.alt=names[item.id]+say('赞赏码',' support code');
        img.onerror=()=>{
          img.remove();
          note.textContent=say('赞赏码暂时无法加载','This code is unavailable.');
        };
        img.src='./'+item.image(n);
        note.textContent=item.fixed(n)?say('请在付款前核对收款人和金额。','Check the recipient and amount before paying.'):
          say('建议 ¥'+n+'，请扫码后自行填写。','Suggested ¥'+n+'. Enter the amount after scanning.');
        result.append(img);
      }else{
        const paypal=item.id==='paypal';
        note.textContent=paypal?say('前往 PayPal 核对收款人及美元金额。','Review the recipient and USD amount on PayPal.'):
          say('在爱发电选择方案或自选金额，付款前请核对金额和周期。','Choose a plan or your own amount on Afdian. Check the amount and duration before paying.');
        const link=Object.assign(document.createElement('a'),{
          className:'coffee-out',href:item.url(n),target:globalThis.CirclingAndroid?'_self':'_blank',
          rel:'noopener noreferrer',textContent:say('前往 ','Continue to ')+names[item.id]+' ↗'
        });
        result.append(link);
      }
      result.append(note);
    }
    item.amounts?.forEach((n,j)=>amounts.append(button((item.id==='paypal'?'US$':'¥')+n,()=>amount(n,j))));
    amount(item.amounts?.[0],0);
  }
  if(items.length>1)items.forEach((item,i)=>methods.append(button(names[item.id],()=>choose(item,i))));
  choose(items[0],0);
}
