import { NgModule } from '@angular/core';
import { CommonModule } from '@angular/common';
import { RouterModule, Routes } from '@angular/router';
import { IonicSharedModule } from '../ionic.shared.module';

import { TabsPage } from './tabs.page';
import { AuthGuard } from '../services/auth.guard';

const routes: Routes = [
  {
    path: '',
    component: TabsPage,
    children: [
      {
        path: 'tab1',
        loadChildren: () => import('../tab1/tab1.module').then((m) => m.Tab1PageModule),
      },
      {
        path: 'tab2',
        canActivate: [AuthGuard],
        loadChildren: () => import('../tab2/tab2.module').then((m) => m.Tab2PageModule),
      },
      {
        path: 'dashboard',
        canActivate: [AuthGuard],
        loadChildren: () => import('../dashboard/dashboard.module').then((m) => m.DashboardPageModule),
      },
      {
        path: 'tabla',
        canActivate: [AuthGuard],
        loadChildren: () => import('../expenses-table/expenses-table.module').then((m) => m.ExpensesTablePageModule),
      },
      {
        path: 'mapa',
        canActivate: [AuthGuard],
        loadChildren: () => import('../map/map.module').then((m) => m.MapPageModule),
      },
      {
        path: 'tab3',
        canActivate: [AuthGuard],
        loadChildren: () => import('../tab3/tab3.module').then((m) => m.Tab3PageModule),
      },
      {
        path: 'editor',
        canActivate: [AuthGuard],
        loadChildren: () => import('../photo-editor/photo-editor.module').then((m) => m.PhotoEditorPageModule),
      },
      {
        path: 'profile',
        canActivate: [AuthGuard],
        loadChildren: () => import('../profile/profile.module').then((m) => m.ProfilePageModule),
      },
      {
        path: '',
        redirectTo: 'tab1',
        pathMatch: 'full',
      },
    ],
  },
];

@NgModule({
  imports: [
    CommonModule,
    IonicSharedModule,
    RouterModule.forChild(routes),
  ],
  declarations: [TabsPage],
})
export class TabsPageModule {}
