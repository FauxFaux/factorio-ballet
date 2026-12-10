script.on_init(function()
  local recipes = {}
  for name, recipe in pairs(prototypes.recipe) do
    local items = {}
    for _, ingredient in ipairs(recipe.ingredients) do
      if ingredient.type == "item" then
        items[#items + 1] = ingredient.name
      end
    end
    if #items > 0 then
      recipes[name] = items
    end
  end
  helpers.write_file("ingredient-order.json", helpers.table_to_json(recipes))
  script.finish_test(true)
end)
