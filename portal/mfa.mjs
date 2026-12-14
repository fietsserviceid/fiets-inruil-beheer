// RFC 6238 TOTP (SHA-1, 6 digits, 30 seconds), compatible with Authenticator apps.
import {createHmac,randomBytes,timingSafeEqual} from 'node:crypto';
const alphabet='ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
export function encodeBase32(bytes){let bits=0,v=0,s='';for(const b of bytes){v=(v<<8)|b;bits+=8;while(bits>=5){s+=alphabet[(v>>>(bits-=5))&31]}}if(bits)s+=alphabet[(v<<(5-bits))&31];return s}
export function decodeBase32(s){if(typeof s!=='string'||!/^[A-Z2-7]{32,64}$/.test(s))throw Error('MFA-configuratie ongeldig');let v=0,bits=0;const out=[];for(const c of s){v=(v<<5)|alphabet.indexOf(c);bits+=5;if(bits>=8)out.push((v>>>(bits-=8))&255)}const bytes=Buffer.from(out);if(encodeBase32(bytes)!==s)throw Error('MFA-configuratie ongeldig');return bytes}
export function totp(secret,counter){const b=Buffer.alloc(8);b.writeBigUInt64BE(BigInt(counter));const h=createHmac('sha1',decodeBase32(secret)).update(b).digest(),i=h.at(-1)&15;return String((h.readUInt32BE(i)&0x7fffffff)%1000000).padStart(6,'0')}
export function matchCounter(secret,code,time=Date.now()){if(typeof code!=='string'||!/^\d{6}$/.test(code))return null;const c=Math.floor(time/30000);for(const n of [c,c-1,c+1])if(n>=0&&timingSafeEqual(Buffer.from(totp(secret,n)),Buffer.from(code)))return n;return null}
export const recoveryHash=(pepper,code)=>createHmac('sha256',pepper).update('recovery:'+code).digest('hex');
export function generateMfa(pepper){if(typeof pepper!=='string'||pepper.length<32)throw Error('MFA_RECOVERY_PEPPER vereist');const secret=encodeBase32(randomBytes(20));const codes=Array.from({length:10},()=>randomBytes(16).toString('hex').toUpperCase());return {secret,codes,hashes:codes.map(c=>recoveryHash(pepper,c))}}
