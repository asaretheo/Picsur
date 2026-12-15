import { Component, ChangeDetectionStrategy } from '@angular/core';
import { DropzoneComponent } from '@ngx-dropzone/cdk';

@Component({
  standalone: false,
  selector: 'my-dropzone',
  templateUrl: './dropzone.component.html',
  changeDetection: ChangeDetectionStrategy.Eager,
  styleUrls: ['./dropzone.component.scss'],
})
export class CustomDropzone extends DropzoneComponent {
  onContainerClick() {
    this.openFilePicker();
  }
}
