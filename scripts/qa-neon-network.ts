/** Test-process-only workaround for the diagnosed macOS resolver failure. TLS stays verified. */
import { lookup } from 'node:dns';
import { Resolver } from 'node:dns/promises';
import { Agent, getGlobalDispatcher, setGlobalDispatcher } from 'undici';

export function installQaNeonDns() {
  const resolver=new Resolver();resolver.setServers(['1.1.1.1','8.8.8.8']);
  const previous=getGlobalDispatcher();
  const dispatcher=new Agent({connect:{lookup(hostname,options,callback){
    if(hostname!=='api.c-12.us-east-1.aws.neon.tech'){lookup(hostname,options,callback);return;}
    void resolver.resolve4(hostname).then(addresses=>{
      if(options.all)callback(null,addresses.map(address=>({address,family:4})));
      else callback(null,addresses[0],4);
    }).catch(error=>callback(error,[]));
  }}});
  setGlobalDispatcher(dispatcher);
  return async()=>{setGlobalDispatcher(previous);await dispatcher.close();};
}
