import { NgModule } from '@angular/core';
import { CommonModule } from '@angular/common';
import { RouterModule } from '@angular/router';
import { IonicSharedModule } from '../ionic.shared.module';
import { PhotoEditorPage } from './photo-editor.page';

@NgModule({
  imports: [
    CommonModule,
    IonicSharedModule,
    RouterModule.forChild([{ path: '', component: PhotoEditorPage }]),
  ],
  declarations: [PhotoEditorPage],
})
export class PhotoEditorPageModule {}
