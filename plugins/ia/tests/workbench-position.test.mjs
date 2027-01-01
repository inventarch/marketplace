import {test} from 'node:test';
import assert from 'node:assert/strict';
import {route} from '../scripts/lib/workbench-position.mjs';

test('a redirect changes focus without assigning or erasing prior work',()=>{
 const data={extra:new Map(),edges:[]};
 const item={id:'work-b',title:'Restoring the orchard boundary',stages:[
   {id:'soil',desk:'Soil inspection',status:'ready'},
   {id:'water',desk:'Water quality',status:'ready'}
 ]};
 const first={id:'work-a',title:'Planting',stages:[{id:'grow',desk:'Cultivation',status:'start',actor:'grower'}]};
 const snapshot={items:[first,item]};
 const focus=s=>route(data,s,undefined,snapshot);
 assert.equal(focus().desk,undefined);
 assert.equal(focus('Planting').desk,'Cultivation');
 assert.equal(focus(item.title).desk,undefined);
 assert.equal(focus('Water quality for '+item.title).stage,'water');
 assert.equal(focus('work-b soil').stage,'soil');
 assert.equal(first.stages[0].actor,'grower');
 assert.equal(item.stages[0].actor,undefined);
});
