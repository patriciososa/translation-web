/** The address parameter that turns Google Analytics off (`?interno=1`) or back on (`?interno=0`) in a browser. */
const INTERNAL_PARAM = 'interno'
const INTERNAL_KEY = 'ga.internal'

/**
 * The inline script that starts Google's tag: Google's own snippet, preceded by
 * the switch that keeps our tests out of the figures. Opening any page of the
 * site with `?interno=1` is remembered in that browser, and from then on the
 * tag sends nothing from it, through the property Google documents for opting
 * out (`window['ga-disable-<id>']`), which has to be set before `config`. Where
 * the browser keeps no storage, the switch lasts for that page load only.
 */
export function gaInitScript(measurementId: string, parameters: Record<string, string>): string {
  const id = JSON.stringify(measurementId)
  return [
    `(function(){`,
    `var choice=new URLSearchParams(location.search).get('${INTERNAL_PARAM}'),internal=choice==='1';`,
    `try{`,
    `if(choice==='1')localStorage.setItem('${INTERNAL_KEY}','1');`,
    `if(choice==='0')localStorage.removeItem('${INTERNAL_KEY}');`,
    `internal=localStorage.getItem('${INTERNAL_KEY}')==='1'`,
    `}catch(e){}`,
    `if(internal)window['ga-disable-'+${id}]=true`,
    `})();`,
    `window.dataLayer=window.dataLayer||[];`,
    `function gtag(){window.dataLayer.push(arguments)}`,
    `gtag('js',new Date());`,
    `gtag('config',${id},${JSON.stringify(parameters)});`,
  ].join('')
}
