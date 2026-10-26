import { NgModule } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { RouterModule, Routes } from '@angular/router';
import { IonicSharedModule } from '../ionic.shared.module';

import { ExpensesTablePage } from './expenses-table.page';
import { NetworkIndicatorComponent } from './network-indicator.component';

const routes: Routes = [{ path: '', component: ExpensesTablePage }];

@NgModule({
  imports: [CommonModule, FormsModule, IonicSharedModule, RouterModule.forChild(routes)],
  declarations: [ExpensesTablePage, NetworkIndicatorComponent],
  exports: [NetworkIndicatorComponent],
})
export class ExpensesTablePageModule {}
