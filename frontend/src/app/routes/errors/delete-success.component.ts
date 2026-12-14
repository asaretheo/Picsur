import { Component, ChangeDetectionStrategy } from '@angular/core';

@Component({
  standalone: false,
  changeDetection: ChangeDetectionStrategy.Eager,
  template: `
    <h1>Image Successfully Deleted!</h1>
    <p>Thank you for using Picsur.</p>
  `,
})
export class ImageDeleteSuccessComponent {}
