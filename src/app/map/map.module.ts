import { NgModule } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { RouterModule, Routes } from '@angular/router';
import { IonicSharedModule } from '../ionic.shared.module';

import { MapPage } from './map.page';

const routes: Routes = [{ path: '', component: MapPage }];

@NgModule({
  imports: [CommonModule, FormsModule, IonicSharedModule, RouterModule.forChild(routes)],
  declarations: [MapPage],
})
export class MapPageModule {}
