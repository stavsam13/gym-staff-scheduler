import type { RouteObject } from 'react-router'
import { AppShell } from './layout/AppShell'
import { NotFound, RouteError } from './pages/Errors'
import { Overview } from './pages/Overview'
import {
  EmployeesPage,
  LeavePage,
  MonthPage,
  SettingsPage,
  SetupPage,
  ShiftsPage,
  WeekPage,
} from './pages/Placeholders'

export const routes: RouteObject[] = [
  {
    element: <AppShell />,
    errorElement: <RouteError />,
    children: [
      { index: true, element: <Overview /> },
      { path: 'month', element: <MonthPage /> },
      { path: 'week', element: <WeekPage /> },
      { path: 'employees', element: <EmployeesPage /> },
      { path: 'leave', element: <LeavePage /> },
      { path: 'shifts', element: <ShiftsPage /> },
      { path: 'settings', element: <SettingsPage /> },
      { path: 'setup', element: <SetupPage /> },
      { path: '*', element: <NotFound /> },
    ],
  },
]
