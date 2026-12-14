// UBL-shaped test data only. Never an official invoice or an import-ready Peppol message.
// Only amounts, approved line items and period are reused; party details are fictitious.
const xml=v=>{const s=String(v??'');if(/[\x00-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff]/.test(s))throw Error('Ongeldige XML-tekst');return s.replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[c]))};
const cents=v=>{if(!Number.isSafeInteger(v)||v<0||v>12100000)throw Error('Ongeldig factuurbedrag');return (v/100).toFixed(2)};
export function testInvoice(s,number,issued,due){
 if(!/^TEST-FSI-[0-9]{4}-[0-9]{6}$/.test(number))throw Error('Ongeldig testnummer');
 const a=s.amounts,p=s.period;
 if(a.currency!=='EUR'||a.vat_rate!==21||a.vat_cents!==Math.round(a.net_cents*21/100)||a.total_cents!==a.net_cents+a.vat_cents)throw Error('Ongeldige factuurtotalen');
 if(!Array.isArray(s.lines)||s.lines.length!==1)throw Error('Ongeldige factuurregels: heropen en controleer oudere concepten opnieuw');
 const l=s.lines[0];if(l.quantity!==1||l.unit!=='C62'||l.vat_category!=='S'||l.vat_rate!==21||l.unit_price_cents!==a.net_cents||l.line_net_cents!==a.net_cents)throw Error('Ongeldige factuurregel');
 const known={calculator:'Jaarlicentie inruilcalculator',loyalty:'Servicepakket inclusief inruilcalculator – loyaliteit',intro:'Servicepakket inclusief inruilcalculator – introductie',starly:'Servicepakket inclusief inruilcalculator – Starly',regular:'Servicepakket inclusief inruilcalculator'};
 if(!Object.hasOwn(known,s.plan_id))throw Error('Ongeldig servicepakket');
 const amount=(tag,v)=>'<cbc:'+tag+' currencyID="EUR">'+cents(v)+'</cbc:'+tag+'>';
 const tax='<cac:TaxCategory><cbc:ID>S</cbc:ID><cbc:Percent>21</cbc:Percent><cac:TaxScheme><cbc:ID>VAT</cbc:ID></cac:TaxScheme></cac:TaxCategory>';
 const party=(tag,name)=>'<cac:'+tag+'><cac:Party><cac:PartyName><cbc:Name>'+xml(name)+'</cbc:Name></cac:PartyName><cac:PostalAddress><cbc:StreetName>Fictieve teststraat</cbc:StreetName><cbc:CityName>Testplaats</cbc:CityName><cbc:PostalZone>0000 XX</cbc:PostalZone><cac:Country><cbc:IdentificationCode>NL</cbc:IdentificationCode></cac:Country></cac:PostalAddress><cac:PartyLegalEntity><cbc:RegistrationName>'+xml(name)+'</cbc:RegistrationName></cac:PartyLegalEntity></cac:Party></cac:'+tag+'>';
 return '<?xml version="1.0" encoding="UTF-8"?>\n'+
 '<!-- TEST ONLY: NOT AN INVOICE. NO PAYMENT, IMPORT OR TRANSMISSION. -->\n'+
 '<Invoice xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2" xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2" xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2">\n'+
 '<cbc:CustomizationID>urn:fietsserviceid:internal:test-only:v1</cbc:CustomizationID>\n'+
 '<cbc:ID>'+xml(number)+'</cbc:ID><cbc:IssueDate>'+xml(issued)+'</cbc:IssueDate><cbc:DueDate>'+xml(due)+'</cbc:DueDate><cbc:InvoiceTypeCode>380</cbc:InvoiceTypeCode><cbc:Note>TEST – GEEN FACTUUR – NIET BOEKEN, BETALEN OF VERSTUREN</cbc:Note><cbc:DocumentCurrencyCode>EUR</cbc:DocumentCurrencyCode><cbc:BuyerReference>TEST-REFERENTIE</cbc:BuyerReference>\n'+
 '<cac:InvoicePeriod><cbc:StartDate>'+xml(p.start)+'</cbc:StartDate><cbc:EndDate>'+xml(p.end)+'</cbc:EndDate></cac:InvoicePeriod>\n'+
 party('AccountingSupplierParty','Fictieve testleverancier')+'\n'+party('AccountingCustomerParty','Fictieve testdealer')+'\n'+
 '<cac:TaxTotal>'+amount('TaxAmount',a.vat_cents)+'<cac:TaxSubtotal>'+amount('TaxableAmount',a.net_cents)+amount('TaxAmount',a.vat_cents)+tax+'</cac:TaxSubtotal></cac:TaxTotal>\n'+
 '<cac:LegalMonetaryTotal>'+amount('LineExtensionAmount',a.net_cents)+amount('TaxExclusiveAmount',a.net_cents)+amount('TaxInclusiveAmount',a.total_cents)+amount('PayableAmount',a.total_cents)+'</cac:LegalMonetaryTotal>\n'+
 '<cac:InvoiceLine><cbc:ID>1</cbc:ID><cbc:InvoicedQuantity unitCode="C62">1</cbc:InvoicedQuantity>'+amount('LineExtensionAmount',a.net_cents)+'<cac:Item><cbc:Name>'+xml(known[s.plan_id])+'</cbc:Name><cac:ClassifiedTaxCategory><cbc:ID>S</cbc:ID><cbc:Percent>21</cbc:Percent><cac:TaxScheme><cbc:ID>VAT</cbc:ID></cac:TaxScheme></cac:ClassifiedTaxCategory></cac:Item><cac:Price>'+amount('PriceAmount',a.net_cents)+'</cac:Price></cac:InvoiceLine>\n</Invoice>\n';
}
