import express from 'express'
import jwtMiddleware, { authorizeRoles } from '../middlewares/jwtMiddleware.js'
import { allClaimsController, allUserController, contactController, userController, warningController } from '../controllers/adminController.js'
// import { adminAllClaimsController } from '../controllers/claimController.js'

const adminRouter=express.Router()


adminRouter.get('/all-claims',jwtMiddleware,authorizeRoles('admin'),allClaimsController)
adminRouter.get('/all-users',jwtMiddleware,authorizeRoles('admin'),allUserController)
adminRouter.put('/user/:id',jwtMiddleware,authorizeRoles('admin'),userController)
adminRouter.post('/warning',jwtMiddleware,authorizeRoles('admin'),warningController)
adminRouter.post('/contact',contactController)

export default adminRouter
