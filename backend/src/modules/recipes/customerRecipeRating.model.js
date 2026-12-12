import mongoose from 'mongoose'

// Customer feedback is separate from editorial RecipeReview and Community reviews.
// A deterministic primary key guarantees one rating per customer and recipe,
// including concurrent first submissions before secondary indexes are built.
const customerRecipeRatingSchema = new mongoose.Schema({
  _id: { type: String, required: true },
  recipeKey: { type: String, required: true, immutable: true },
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, immutable: true },
  rating: { type: Number, required: true, min: 1, max: 5, validate: Number.isInteger },
}, { timestamps: true, collection: 'customerRecipeRatings' })
customerRecipeRatingSchema.index({ recipeKey: 1 })

export const CustomerRecipeRating = mongoose.models.CustomerRecipeRating ||
  mongoose.model('CustomerRecipeRating', customerRecipeRatingSchema)
