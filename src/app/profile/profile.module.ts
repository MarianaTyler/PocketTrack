import { NgModule } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { RouterModule } from '@angular/router';
import { IonicSharedModule } from '../ionic.shared.module';
import { ProfilePage } from './profile.page';
import { ContextPanelComponent } from './context-panel/context-panel.component';

@NgModule({
  imports: [
    CommonModule,
    FormsModule,
    IonicSharedModule,
    RouterModule.forChild([{ path: '', component: ProfilePage }]),
  ],
  declarations: [ProfilePage, ContextPanelComponent],
})
export class ProfilePageModule {}
