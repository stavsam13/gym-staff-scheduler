import type { RouteObject } from 'react-router'
import { AppShell } from './layout/AppShell'
import { NotFound, RouteError } from './pages/Errors'
import { Overview } from './pages/Overview'
import { SettingsPage } from './pages/SettingsPage'
import { ShiftsPage } from './pages/shifts/ShiftsPage'
import { EmployeePage } from './pages/employees/EmployeePage'
import { EmployeesPage } from './pages/employees/EmployeesPage'
import { LeavePage } from './pages/leave/LeavePage'
import { SetupPage } from './pages/setup/SetupPage'
import { MonthPage } from './pages/roster/MonthPage'
import { WeekPage } from './pages/roster/WeekPage'

export const routes: RouteObject[] = [
  {
    element: <AppShell />,
    errorElement: <RouteError />,
    children: [
      { index: true, element: <Overview /> },
      { path: 'month', element: <MonthPage /> },
      { path: 'week', element: <WeekPage /> },
      { path: 'employees', element: <EmployeesPage /> },
      { path: 'employees/:id', element: <EmployeePage /> },
      { path: 'leave', element: <LeavePage /> },
      { path: 'shifts', element: <ShiftsPage /> },
      { path: 'settings', element: <SettingsPage /> },
      { path: 'setup', element: <SetupPage /> },
      { path: '*', element: <NotFound /> },
    ],
  },
]
