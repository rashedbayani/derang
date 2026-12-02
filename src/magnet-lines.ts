import { afterNextRender, Component, DestroyRef, ElementRef, inject, viewChild } from '@angular/core';

type Needle = {x:number; y:number; angle:number; speed:number; rest:number};

@Component({
  selector:'derang-magnet-lines',
  template:'<canvas #field aria-hidden="true"></canvas>',
  styles:':host,canvas{display:block;width:100%;height:100%}',
})
export class MagnetLines {
  private readonly field = viewChild.required<ElementRef<HTMLCanvasElement>>('field');
  private readonly destroy = inject(DestroyRef);

  constructor() {
    afterNextRender(() => this.mount(this.field().nativeElement));
  }

  private mount(canvas: HTMLCanvasElement) {
    const context = canvas.getContext('2d');
    const stage = canvas.parentElement?.parentElement;
    if (!context || !stage) return;
    const ctx = context;
    const reduced = matchMedia('(prefers-reduced-motion: reduce)');
    const listeners = new AbortController();
    const needles: Needle[] = [];
    let width = 0, height = 0, frame = 0;
    let visible = true;
    let pointer: {x:number;y:number} | undefined;
    let pulse: {x:number;y:number;at:number} | undefined;

    const draw = (time: number) => {
      frame = 0;
      ctx.clearRect(0,0,width,height);
      const animated = !reduced.matches;
      const cursor = pointer ?? {x:width*(.50 + .28*Math.sin(time/4600)),y:height*(.49 + .19*Math.cos(time/3900))};
      for (const needle of needles) {
        const dx = cursor.x - needle.x;
        const dy = cursor.y - needle.y;
        const distance = Math.hypot(dx,dy);
        const influence = animated ? Math.max(0,1-distance/270) : 0;
        const turn = Math.atan2(dy,dx)-needle.rest;
        const shortest = .5*Math.atan2(Math.sin(turn*2),Math.cos(turn*2));
        let target = needle.rest + shortest*influence*Math.min(1,150/Math.max(1,distance));
        if (animated && pulse) {
          const elapsed = time - pulse.at;
          const local = Math.hypot(needle.x-pulse.x,needle.y-pulse.y);
          target += Math.sin(local/24-elapsed/54)*Math.max(0,1-elapsed/850)*Math.max(0,1-local/270)*.65;
        }
        needle.speed = animated ? needle.speed*.70 + (target-needle.angle)*.40 : 0;
        needle.angle = animated ? needle.angle + needle.speed : needle.rest;
        const halfLength = 5*(1+influence*.35);
        const x = Math.cos(needle.angle)*halfLength;
        const y = Math.sin(needle.angle)*halfLength;
        const edge = Math.min(1,Math.min(needle.x,width-needle.x,needle.y,height-needle.y)/75);
        ctx.globalAlpha = (.50 + influence*.45)*edge;
        ctx.strokeStyle = influence > .35 ? '#143e3e' : '#555555';
        ctx.beginPath();
        ctx.moveTo(needle.x-x,needle.y-y);
        ctx.lineTo(needle.x+x,needle.y+y);
        ctx.stroke();
      }
      if (pulse && time-pulse.at>850) pulse = undefined;
      if (visible && animated) frame = requestAnimationFrame(draw);
    };
    const restart = () => {
      cancelAnimationFrame(frame);
      frame = 0;
      if (visible || reduced.matches) draw(performance.now());
    };
    const resize = new ResizeObserver(() => {
      width = canvas.clientWidth;
      height = canvas.clientHeight;
      const pixelRatio = Math.min(devicePixelRatio || 1,1.5);
      canvas.width = Math.max(1,Math.round(width*pixelRatio));
      canvas.height = Math.max(1,Math.round(height*pixelRatio));
      ctx.setTransform(pixelRatio,0,0,pixelRatio,0,0);
      ctx.lineWidth = 1.25;
      ctx.lineCap = 'round';
      needles.length = 0;
      for (let y=14; y<height; y+=29) for (let x=14; x<width; x+=29) {
        const rest = Math.sin(x*.29+y*.17)*.25;
        needles.push({x,y,rest,angle:rest,speed:0});
      }
      restart();
    });
    const visibility = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
      restart();
    });
    const point = (event: PointerEvent) => {
      const bounds = canvas.getBoundingClientRect();
      return {x:event.clientX-bounds.left,y:event.clientY-bounds.top};
    };
    stage.addEventListener('pointermove',event => {pointer=point(event);},{signal:listeners.signal,passive:true});
    stage.addEventListener('pointerleave',() => {pointer=undefined;},{signal:listeners.signal});
    stage.addEventListener('pointerdown',event => {pulse={...point(event),at:performance.now()};},{signal:listeners.signal,passive:true});
    reduced.addEventListener('change',restart,{signal:listeners.signal});
    resize.observe(canvas);
    visibility.observe(stage);
    this.destroy.onDestroy(() => {
      listeners.abort();
      resize.disconnect();
      visibility.disconnect();
      cancelAnimationFrame(frame);
    });
  }
}
