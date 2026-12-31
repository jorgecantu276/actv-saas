import {test} from 'node:test';
import assert from 'node:assert/strict';
import {calendarMatches, calendarSearchTerms} from '../../features/race-discovery/calendar-search.ts';
import {communityCheckoutExpectation, communityOptionNotice, communityEventMetadata, communityRegistrationKeys, visibleCommunityEvents} from '../../features/race-discovery/community-calendar-view.ts';

const option=(event_id,name,event_date,checkout_slug='venta')=>({event_id,name,event_date,checkout_slug,distance:'10K'});
const row=(id,event_date,name,registration_options,fields={})=>({
  id,event_date,name,registration_options,status:'scheduled',organizer:'ACTV',venue:'Matamoros',
  distance:null,flyer_path:id+'.jpg',linked_event_id:null,checkout_slug:null,...fields,
});

test('a filtered calendar only hydrates visible entries and keeps whole-calendar deduplication keys',()=>{
  const rows=[
    row('park','2027-01-10','Carrera del parque',[option('race-a','Medio Maratón','2027-01-10','race-a')]),
    row('coast','2027-02-20','Carrera costera',[option('race-b','5K Costa','2027-02-20','race-b')]),
    row('other-year','2028-01-10','Maratón 2028',[option('race-c','Maratón','2028-01-10','race-c')]),
  ].map(communityEventMetadata);
  const query=calendarSearchTerms('maraton');
  const visible=visibleCommunityEvents(rows,'2027',(...fields)=>calendarMatches(query,...fields),date=>date);
  assert.deepEqual(visible.map(event=>event.id),['park']);
  assert.deepEqual(visible.map(event=>event.flyer_path),['park.jpg']);
  assert.deepEqual(visible.flatMap(event=>event.registrationOptions.map(option=>communityCheckoutExpectation(event,option))),
    [{eventId:'race-a',slug:'race-a',date:'2027-01-10'}]);
  assert.deepEqual([...communityRegistrationKeys(rows)],['race-a:2027-01-10','race-b:2027-02-20','race-c:2028-01-10']);
});

test('legacy singular registration and explicit empty modern registrations retain their meanings',()=>{
  const legacy=communityEventMetadata(row('legacy','2027-03-14','Legacy race',undefined,{
    linked_event_id:'legacy-race',checkout_slug:'legacy-checkout',distance:'5K',
  }));
  assert.deepEqual(legacy.registrationOptions,[{eventId:'legacy-race',name:'Legacy race',distance:'5K',
    eventDate:'2027-03-14',checkoutSlug:'legacy-checkout'}]);
  const unlinked=communityEventMetadata(row('legacy','2027-03-14','Legacy race',[],{
    linked_event_id:'legacy-race',checkout_slug:'legacy-checkout',
  }));
  assert.equal(unlinked.registrationOptions.length,0);
});

test('tentative, cancelled, date-mismatched or absent checkout options cannot be offered',()=>{
  const dated=row('race','2027-02-20','Carrera',[option('a','Folio','2027-02-21'),option('b','Folio','2027-02-20',null)]);
  const meta=communityEventMetadata(dated);
  assert.equal(communityCheckoutExpectation(meta,meta.registrationOptions[0]),null);
  assert.equal(communityCheckoutExpectation(meta,meta.registrationOptions[1]),null);
  for(const status of ['tentative','cancelled','postponed']){
    const blocked=communityEventMetadata(row('race','2027-02-20','Carrera',[option('a','Folio','2027-02-20')],{status}));
    assert.equal(communityCheckoutExpectation(blocked,blocked.registrationOptions[0]),null);
  }
  const words=calendarSearchTerms('folio');
  assert.equal(visibleCommunityEvents([meta],'',(...fields)=>calendarMatches(words,...fields),date=>date).length,1);
  const query=calendarSearchTerms('etiqueta antigua');
  const mismatch=communityEventMetadata(row('race','2027-02-20','Carrera',[option('a','Etiqueta antigua','2027-02-21')]));
  assert.equal(visibleCommunityEvents([mismatch],'',(...fields)=>calendarMatches(query,...fields),date=>date).length,0);
});

test('malformed registration metadata is rejected before any hydration',()=>{
  assert.throws(()=>communityEventMetadata(row('invalid','2027-02-30','Invalid',[])));
  assert.throws(()=>communityEventMetadata(row('invalid','2027-02-20','Invalid',[null])));
  assert.throws(()=>communityEventMetadata(row('invalid','2027-02-20','Invalid',[option('a','Folio','2027-02-20',{})])));
});

test('linked race disruption suppresses its purchase and clarifies stale date independently of other options',()=>{
  const meta=communityEventMetadata(row('race','2027-02-20','Carrera',[{...option('a','5K','2027-03-01'),phase:'postponed',public_notice:'Nueva fecha por confirmar'},{...option('b','10K','2027-02-20'),phase:'scheduled'}]));
  assert.equal(communityCheckoutExpectation(meta,meta.registrationOptions[0]),null);
  assert.match(communityOptionNotice(meta.event_date,meta.registrationOptions[0],date=>date),/Aplazada.*2027-03-01/);
  assert.deepEqual(communityCheckoutExpectation(meta,meta.registrationOptions[1]),{eventId:'b',slug:'venta',date:'2027-02-20'});
});

test('distance filters accept common kilometer spellings without matching longer distances', () => {
  const five = calendarSearchTerms('5K');
  assert.equal(calendarMatches(five, 'Matamoros 5 km'), true);
  assert.equal(calendarMatches(five, 'Ruta 15K'), false);
  assert.equal(calendarMatches(calendarSearchTerms('10 km enero'), '10K', '8 de enero de 2027'), true);
  assert.equal(calendarMatches(calendarSearchTerms('5K'), '5 y 10K'), false);
});
