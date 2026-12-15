import {
  Directive,
  ElementRef,
  EventEmitter,
  OnDestroy,
  OnInit,
  Output,
} from '@angular/core';

// Minimal replacement for the abandoned @ngui/common NguiInviewDirective
@Directive({
  standalone: false,
  selector: '[nguiInview],[nguiOutview]',
})
export class InviewDirective implements OnInit, OnDestroy {
  @Output() nguiInview = new EventEmitter<IntersectionObserverEntry>();
  @Output() nguiOutview = new EventEmitter<IntersectionObserverEntry>();

  private observer?: IntersectionObserver;

  constructor(private readonly element: ElementRef<HTMLElement>) {}

  ngOnInit() {
    this.observer = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (entry.isIntersecting) this.nguiInview.emit(entry);
        else this.nguiOutview.emit(entry);
      }
    });
    this.observer.observe(this.element.nativeElement);
  }

  ngOnDestroy() {
    this.observer?.disconnect();
  }
}
