@echo off
REM QA Miss Chulerias - puerto 3102, BD y frontend SEPARADOS de produccion
setlocal
set PORT=3102
set DB_PATH=D:\mch_crm_full\server\inventory.qa.db
set FRONTEND_DIR=D:\mch_crm_full\client\dist_qa
set LOGS_DIR=D:\mch_crm_full\server\logs_qa
set UPLOAD_DIR=D:\mch_crm_full\server\uploads_qa
set BACKUP_DIR=D:\mch_crm_full\server\backups_qa
cd /d D:\mch_crm_full\server
C:\nodejs\node-v24.16.0-win-x64\node.exe index.js >> D:\mch_crm_full\server\logs_qa\qa_stdout.log 2>&1
