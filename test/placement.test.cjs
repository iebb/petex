const {test}=require('node:test'),assert=require('node:assert/strict');
const {snapPosition,walkTarget,dragPosition}=require('../app/placement.cjs');
const area={x:-1600,y:50,width:1600,height:1000};
test('edge snapping works on negative-coordinate displays and leaves distant positions alone',()=>{
  assert.deepEqual(snapPosition({x:-1592,y:63,width:192,height:208},area),{x:-1600,y:50});
  assert.deepEqual(snapPosition({x:-200,y:833,width:192,height:208},area),{x:-192,y:842});
  assert.deepEqual(snapPosition({x:-900,y:200,width:192,height:208},area),{x:-900,y:200});
});
test('short walks stay inside their starting display and stop at its edges',()=>{
  assert.deepEqual(walkTarget({x:-1580,y:300,width:192,height:208},area,'running-left',96),{x:-1600,y:300});
  assert.deepEqual(walkTarget({x:-200,y:300,width:192,height:208},area,'running-right',96),{x:-192,y:300});
});
test('a drag crosses shared edges smoothly but stops at gaps, corners and the edge of the desktop',()=>{
  const right={x:0,y:0,width:1200,height:850},top={x:0,y:-920,width:1100,height:920};
  const displays=[area,right,top].map(workArea=>({workArea}));
  const bounds={x:-60,y:200,width:140,height:152};
  for(const side of [area,right])assert.deepEqual(dragPosition(bounds,side,displays),{x:-60,y:200});
  for(const side of [top,right])assert.deepEqual(dragPosition({...bounds,x:80,y:-25},side,displays),{x:80,y:-25});
  assert.deepEqual(dragPosition({...bounds,y:888},area,displays),{x:-140,y:888});
  assert.deepEqual(dragPosition({...bounds,x:-1680},area,displays),{x:-1600,y:200});
  assert.deepEqual(dragPosition(bounds,area,[{workArea:area},{workArea:{...right,x:20}}]),{x:-140,y:200});
});
