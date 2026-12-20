import {test} from 'node:test';
import assert from 'node:assert/strict';
import {calculateQuoteMoney} from '../../features/quotations/quote-money.ts';

const lines=[
  {id:'fixed',nombre:'Fijo',tipo:'Fijo',precio_unitario:'10.01'},
  {id:'runner',nombre:'Por atleta',tipo:'Por Atleta',precio_unitario:'0.17'},
];

test('quote preview keeps cent-exact custom fixed and runner prices for every discount mode',()=>{
  const cases=[
    ['Fijo',1.01,[10.52,1.01,1.52,11.03]],
    ['Porcentaje',5,[10.52,0.53,1.60,11.59]],
    ['Por Atleta',0.17,[10.52,0.51,1.60,11.61]],
  ];
  for(const [mode,units,expected] of cases){
    const q=calculateQuoteMoney(lines,3,mode,units);
    assert.deepEqual([q.subtotal,q.descuento,q.iva,q.total],expected);
    assert.deepEqual(q.lines.map(line=>line.total_linea),[10.01,0.51]);
  }
});

test('quote preview rounds a half cent discount before applying the existing IVA rate',()=>{
  const q=calculateQuoteMoney([{...lines[0],precio_unitario:0.10}],1,'Porcentaje',5);
  assert.deepEqual([q.subtotal,q.descuento,q.iva,q.total],[0.10,0.01,0.01,0.10]);
  const tax=calculateQuoteMoney([{...lines[0],precio_unitario:'9.99'}],1,'Fijo',0);
  assert.deepEqual([tax.iva,tax.total],[1.60,11.59]);
});

test('quote preview rejects bad prices, non-finite and out-of-range totals',()=>{
  for(const invalid of [-1,NaN,Infinity,'10.001','', '1000000000000']){
    assert.throws(()=>calculateQuoteMoney([{...lines[0],precio_unitario:invalid}],1,'Fijo',0));
  }
  assert.throws(()=>calculateQuoteMoney(lines,3,'Porcentaje',101));
  assert.throws(()=>calculateQuoteMoney(lines,3,'Fijo',20));
  assert.throws(()=>calculateQuoteMoney(lines,3,'Por Atleta',-0.01));
  assert.throws(()=>calculateQuoteMoney(lines,1.5,'Fijo',0));
  assert.throws(()=>calculateQuoteMoney([{...lines[1],precio_unitario:999999999999.99}],2,'Fijo',0));
});
