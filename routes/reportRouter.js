import express from 'express'
import { addPostReportController, addUserReportController, dismissController, getAllReportsController, updateReportController } from '../controllers/reportController.js'
import jwtMiddleware from '../middlewares/jwtMiddleware.js'
import { authorizeRoles } from '../middlewares/jwtMiddleware.js'

const reportRouter=express.Router()

reportRouter.post('/post',jwtMiddleware,addPostReportController)
reportRouter.post('/user',jwtMiddleware,addUserReportController)
reportRouter.get('/',jwtMiddleware,authorizeRoles('admin'),getAllReportsController)
reportRouter.put('/dismiss/:id',jwtMiddleware,authorizeRoles('admin'),dismissController)
reportRouter.put('/update/:id',jwtMiddleware,authorizeRoles('admin'),updateReportController)
export default reportRouter
