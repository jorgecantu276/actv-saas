import assert from 'node:assert/strict';

// Exercise real authenticated RPCs in the disposable Supabase test stack.
export async function approvedOrganizer(applicant, manager, name) {
  const submit = () => applicant.rpc('actv_organizer_signup', { p_name: name });
  const pending = await submit();
  assert.equal(pending.error, null);
  assert.equal(pending.data.status, 'pending');
  const request = pending.data.request_id;
  const list = { p_offset: 0 };
  assert.equal((await applicant.rpc('actv_organizer_applications', list)).error?.code, '42501');
  const queue = await manager.rpc('actv_organizer_applications', list);
  assert.equal(queue.error, null);
  const row = queue.data.find(item => item.id === request);
  assert.equal(row?.name, name);
  assert.ok(row.email);
  const review = { p_request: request, p_approve: true, p_email: row.email };
  assert.equal((await applicant.rpc('actv_review_organizer', review)).error?.code, '42501');
  const result = await manager.rpc('actv_review_organizer', review);
  assert.equal(result.error, null);
  assert.equal(result.data.status, 'approved');
  const approved = await submit();
  assert.equal(approved.error, null);
  assert.ok(approved.data.organizer_id);
  return approved.data;
}
