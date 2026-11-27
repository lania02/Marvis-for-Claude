@echo off
node "%~dp0scripts\start-tracker.mjs" --open
if errorlevel 1 pause
