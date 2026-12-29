const { z } = require("zod");

const ALLOWED_CATEGORIES = [
  "Lego City",
  "Lego Star War",
  "Lego Architecture",
  "Lego Car",
];

const safeImageUrl = z
  .string()
  .trim()
  .min(1, "Image URL is required")
  .max(1000, "Image URL is too long")
  .refine(
    (val) =>
      val.startsWith("/images/") ||
      /^https?:\/\/.+/i.test(val),
    "Image must be a valid http(s) URL or /images/ path"
  );

const createToySchema = z.object({
  productName: z
    .string()
    .trim()
    .min(2, "Product name must be at least 2 characters")
    .max(140, "Product name must be 140 characters or fewer"),
  image: safeImageUrl,
  sellerName: z.string().trim().max(100).optional(),
  subCategory: z.enum(ALLOWED_CATEGORIES, {
    message: "Please select a valid category",
  }),
  price: z.coerce
    .number()
    .finite()
    .min(0, "Price must be 0 or greater")
    .max(100000, "Price exceeds maximum allowed value"),
  rating: z.coerce
    .number()
    .finite()
    .min(0, "Rating must be at least 0")
    .max(5, "Rating must be at most 5")
    .optional()
    .default(0),
  availableQuantity: z.coerce
    .number()
    .int("Quantity must be a whole number")
    .min(0, "Quantity must be 0 or greater")
    .max(100000, "Quantity exceeds maximum allowed value"),
  detailsDescription: z
    .string()
    .trim()
    .min(10, "Description must be at least 10 characters")
    .max(2000, "Description must be 2000 characters or fewer"),
});

const updateToySchema = z
  .object({
    price: z.coerce
      .number()
      .finite()
      .min(0, "Price must be 0 or greater")
      .max(100000, "Price exceeds maximum allowed value")
      .optional(),
    availableQuantity: z.coerce
      .number()
      .int("Quantity must be a whole number")
      .min(0, "Quantity must be 0 or greater")
      .max(100000, "Quantity exceeds maximum allowed value")
      .optional(),
    detailsDescription: z
      .string()
      .trim()
      .min(10, "Description must be at least 10 characters")
      .max(2000, "Description must be 2000 characters or fewer")
      .optional(),
  })
  .refine(
    (data) =>
      data.price !== undefined ||
      data.availableQuantity !== undefined ||
      data.detailsDescription !== undefined,
    { message: "At least one updatable field is required" }
  );

const reviewSchema = z.object({
  rating: z.coerce
    .number()
    .finite()
    .min(1, "Rating must be between 1 and 5")
    .max(5, "Rating must be between 1 and 5"),
  comment: z
    .string()
    .trim()
    .min(3, "Comment must be at least 3 characters")
    .max(1000, "Comment must be 1000 characters or fewer"),
  userName: z.string().trim().max(100).optional(),
});

const orderSchema = z.object({
  items: z
    .array(
      z.object({
        toyId: z.string().trim().min(1, "toyId is required"),
        quantity: z.coerce
          .number()
          .int("Quantity must be a whole number")
          .min(1, "Quantity must be at least 1")
          .max(100, "Maximum 100 units per item"),
      })
    )
    .min(1, "Order must contain at least one item")
    .max(50, "Too many line items in one order"),
  shippingAddress: z.object({
    fullName: z.string().trim().min(2, "Full name is required").max(120),
    address: z.string().trim().min(4, "Address is required").max(300),
    city: z.string().trim().min(2, "City is required").max(100),
    postalCode: z.string().trim().min(2, "Postal code is required").max(30),
  }),
});

function formatZodError(error) {
  const issues = Array.isArray(error?.issues) ? error.issues : [];
  const details = issues.map((issue) => ({
    path: Array.isArray(issue.path) ? issue.path.join(".") : "",
    message: issue.message,
  }));
  const message =
    details.length > 0
      ? details.map((d) => (d.path ? `${d.path}: ${d.message}` : d.message)).join("; ")
      : "Validation failed";
  return { error: message, details };
}

module.exports = {
  ALLOWED_CATEGORIES,
  createToySchema,
  updateToySchema,
  reviewSchema,
  orderSchema,
  formatZodError,
};
