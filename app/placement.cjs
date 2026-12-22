function clamp(bounds, area) {
  return {x:Math.round(Math.max(area.x,Math.min(bounds.x,area.x+area.width-bounds.width))),y:Math.round(Math.max(area.y,Math.min(bounds.y,area.y+area.height-bounds.height)))};
}
function snapPosition(bounds,area,threshold=14) {
  const position=clamp(bounds,area);
  for(const [axis,extent] of [['x','width'],['y','height']]) {
    const end=area[axis]+area[extent]-bounds[extent];
    if(Math.abs(position[axis]-area[axis])<=threshold)position[axis]=area[axis];
    else if(Math.abs(position[axis]-end)<=threshold)position[axis]=end;
  }
  return position;
}
// Keep the original grab point while crossing a shared edge. At an outer edge
// (or a gap between displays) keep the pet in reach. A drop always fits on one
// display, including displays to the left of or above the primary display.
function dragPosition(bounds, area, displays) {
  const position=clamp(bounds,area);
  for (const [axis,extent,other,span] of [['x','width','y','height'],['y','height','x','width']]) {
    if (position[axis]===bounds[axis]) continue;
    const before=bounds[axis]<position[axis];
    const edge=area[axis]+(before?0:area[extent]);
    const across=displays.some(({workArea:next})=>
      next[axis]+(before?next[extent]:0)===edge &&
      bounds[other]>=next[other] && bounds[other]+bounds[span]<=next[other]+next[span]);
    if (across) position[axis]=bounds[axis];
  }
  return position;
}
function walkTarget(bounds,area,direction,distance) {
  return clamp({...bounds,x:bounds.x+(direction==='running-left'?-distance:distance)},area);
}
module.exports={snapPosition,walkTarget,dragPosition};
