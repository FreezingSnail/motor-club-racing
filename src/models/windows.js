// Window rectangles use the unscaled exterior model's coordinates: length X,
// height Y. Interior wall textures stretch the same layout over the living grid.
export const vehicleWindows = [
  {
    livingBounds: [-1.95, .20, .43, 1.96], cabBounds: [.20, 1.58, .43, 1.96],
    living: [
      { rect: [-1.785, 1.35, -.735, 1.81] },
      { rect: [-.48, 1.32, 0, 1.82] },
    ],
    cab: [{ rect: [.42, 1.32, 1.29, 1.90], divider: .91 }],
    glass: '#496c70', trim: '#333b38', paint: '#e5d6b4',
  },
  {
    livingBounds: [-1.83, .65, .48, 1.68], cabBounds: [.65, 1.90, .48, 1.68],
    living: [{ rect: [-1.227, 1.08, .19, 1.54], divider: -.525 }],
    cab: [{ rect: [.628, 1.08, 1.434, 1.54] }],
    popTop: [{ rect: [-.765, 1.975, .065, 2.335] }],
    glass: '#678487', trim: '#343e3c', paint: '#e6d7b5',
  },
  {
    livingBounds: [-2.06, .26, 1.18, 2.66], cabBounds: [-.205, .945, 1.185, 1.955],
    living: [{ rect: [-1.58, 1.83, -.72, 2.37], divider: -1.15 }],
    cab: [{ rect: [.01, 1.41, .77, 1.89], divider: .38 }],
    loft: [{ rect: [.425, 2.30, .975, 2.56] }],
    glass: '#49696d', cabGlass: '#66878a', loftGlass: '#66878a', trim: '#41443d', paint: '#e7dbba', cabPaint: '#824b38',
  },

  {
    livingBounds: [-2.65, .65, .50, 2.25], cabBounds: [.65, 2.65, .50, 2.25],
    living: [{rect:[-2.18,1.32,-1.56,1.94], round:true}, {rect:[-.92,1.32,-.30,1.94], round:true}],
    cab: [{rect:[.85,1.30,1.95,1.94], divider:1.40}],
    glass:'#66868a', trim:'#40494a', paint:'#c4c9c4',
  },
];

export function windowDetails(index, zone, trim, glass, paint) {
  return vehicleWindows[index][zone].flatMap(({rect, divider}) => {
    const [x0,y0,x1,y1] = rect;
    const inset = Math.min(.045, (x1-x0)*.1, (y1-y0)*.1);
    const result = [{material:trim, rect}, {material:glass, rect:[x0+inset,y0+inset,x1-inset,y1-inset]}];
    if(divider!==undefined) result.push({material:paint,rect:[divider-.0175,y0+inset,divider+.0175,y1-inset]});
    return result;
  });
}

export function drawWindows(ctx, index, zone, project) {
  const spec = vehicleWindows[index];
  const fill = (color, rect) => {
    const a = project(rect[0],rect[1]), b=project(rect[2],rect[3]);
    ctx.fillStyle=color; ctx.fillRect(Math.min(a[0],b[0]),Math.min(a[1],b[1]),Math.abs(b[0]-a[0]),Math.abs(b[1]-a[1]));
  };
  for (const item of spec[zone]) {
    if (item.round) {
      const [x0,y0,x1,y1] = item.rect;
      const a = project(x0,y0), b = project(x1,y1);
      const cx=(a[0]+b[0])/2, cy=(a[1]+b[1])/2;
      const rx=Math.abs(b[0]-a[0])/2, ry=Math.abs(b[1]-a[1])/2;
      ctx.fillStyle=spec.trim; ctx.beginPath(); ctx.ellipse(cx,cy,rx,ry,0,0,Math.PI*2); ctx.fill();
      ctx.fillStyle=spec[zone+'Glass'] ?? spec.glass; ctx.beginPath(); ctx.ellipse(cx,cy,rx*.80,ry*.80,0,0,Math.PI*2); ctx.fill();
    } else {
      const [detail] = [item];
      const local = { ...spec, [zone]: [detail] };
      const [x0,y0,x1,y1] = detail.rect;
      const inset=Math.min(.045,(x1-x0)*.1,(y1-y0)*.1);
      fill(local.trim, detail.rect);
      fill(local[zone+'Glass'] ?? local.glass,[x0+inset,y0+inset,x1-inset,y1-inset]);
      if (detail.divider !== undefined) fill(local[zone+'Paint'] ?? local.paint,[detail.divider-.0175,y0+inset,detail.divider+.0175,y1-inset]);
    }
  }
}
