// Run locally on the intended private host, never in CI or a public terminal log.
import {writeFileSync} from 'node:fs';
import {randomBytes} from 'node:crypto';
import {generateMfa} from './mfa.mjs';
if(!process.stdout.isTTY||!process.stdin.isTTY)throw Error('Gebruik uitsluitend een privé interactieve terminal');
const file=process.argv[2];if(!file)throw Error('Geef een nieuw privé configuratiebestand op buiten Git');
const pepper=randomBytes(32).toString('hex'),m=generateMfa(pepper);
writeFileSync(file, 'ADMIN_TOTP_SECRET='+m.secret+'\nMFA_RECOVERY_PEPPER='+pepper+'\nMFA_RECOVERY_HASHES='+m.hashes.join(',')+'\n', {mode:0o600,flag:'wx'});
console.log('Privé configuratie aangemaakt. Voer de volgende sleutel handmatig in je Authenticator in (tijdgebaseerd, 6 cijfers, 30 seconden).');
console.log(m.secret);
console.log('Bewaar deze tien eenmalige herstelcodes offline, apart van het wachtwoord:');
for(const c of m.codes)console.log(c);
