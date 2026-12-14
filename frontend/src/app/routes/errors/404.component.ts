import { Component, ChangeDetectionStrategy } from '@angular/core';

@Component({
  standalone: false,
  changeDetection: ChangeDetectionStrategy.Eager,
  template: `
    <h1>404 - Page not found</h1>
    <p>The page you are looking for does not exist.</p>
  `,
})
export class E404Component {}
