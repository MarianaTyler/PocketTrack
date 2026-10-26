import { NgModule } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { RouterModule, Routes } from '@angular/router';
import { IonicSharedModule } from '../ionic.shared.module';
import { DashboardPage } from './dashboard.page';

const routes: Routes = [{ path: '', component: DashboardPage }];

@NgModule({
  imports: [
    CommonModule,
    FormsModule,
    IonicSharedModule,
    RouterModule.forChild(routes),
  ],
  declarations: [DashboardPage],
})
export class DashboardPageModule {}
